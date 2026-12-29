// The Tauri shell: the bridge protocol (src/bridge.tjs) implemented in Rust.
//
// One command, `bridge(method, args)`, so the protocol table in src/bridge.tjs is the only
// list of methods. State (saves, owned products, unlocked achievements) is one JSON file in
// the app's data directory: it survives a restart but not an uninstall, so durability is
// `device`.
//
// A direct build has no store, so a purchase reports `failed`. Store integrations (StoreKit,
// Steamworks) replace `purchase` per target; see the spikes in PLAN.md.
//
// The shell is built with the app's config (`tosijs-native.config.json` among the bundled
// web assets, written at build time). It reads what it may do from that file and never from
// the page: the page is on the other side of a trust boundary. A gated method whose
// capability the config does not declare is refused; see METHOD_CAPABILITY in src/bridge.tjs.
//
// `debug.*` methods exist only in debug builds: the contract suite needs `debug.reset` for
// a fresh state per case, and `bun run contract:tauri` reads the report from `debug.report`.
// An Android app has no inherited environment and no stdout, so there contract mode is a
// `contract` marker file in the data directory (written with `adb shell run-as`), and the
// report goes to logcat (bin/contract-android.ts).
//
// A library, so the same code is the desktop binary (src/main.rs) and the mobile app.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

#[derive(Default, Serialize, Deserialize)]
struct Persisted {
    saves: BTreeMap<String, String>,
    owned: Vec<String>,
    achievements: Vec<String>,
    // The app's task: its interval and last run, in ms. Absent in a save file from before.
    #[serde(default)]
    tasks: TaskRecord,
    // The declared settings' values, by stored key (`display.size` in a group). This shell
    // has no system settings page; the page draws its own.
    #[serde(default)]
    settings: BTreeMap<String, Value>,
}

// The settings a schema declares, by stored key, with the kind of each (src/settings.tjs):
// its properties, and a titled group's.
fn setting_kinds(schema: Option<&Value>) -> BTreeMap<String, &'static str> {
    fn kind(setting: &Value) -> &'static str {
        if setting.get("anyOf").is_some() || setting.get("oneOf").is_some() || setting.get("enum").is_some() {
            return "choice";
        }
        match setting.get("type").and_then(Value::as_str) {
            Some("boolean") => "toggle",
            Some("number") | Some("integer") => "number",
            _ => "text",
        }
    }
    let mut kinds = BTreeMap::new();
    let Some(properties) = schema.and_then(|s| s.get("properties")).and_then(Value::as_object) else {
        return kinds;
    };
    for (key, setting) in properties {
        if setting.get("type").and_then(Value::as_str) == Some("object") {
            if let Some(inner) = setting.get("properties").and_then(Value::as_object) {
                for (child, value) in inner {
                    kinds.insert(format!("{key}.{child}"), kind(value));
                }
            }
        } else {
            kinds.insert(key.clone(), kind(setting));
        }
    }
    kinds
}

#[derive(Default, Serialize, Deserialize)]
struct TaskRecord {
    every: Option<u64>,
    #[serde(rename = "lastRun")]
    last_run: Option<u64>,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

struct Shell {
    path: PathBuf,
    data: Persisted,
    // A background run the app was woken for, waiting for the page: its deadline.
    due: Option<u64>,
    // What the app's config declares, from the bundle. Debug builds may swap it per contract
    // case (`debug.reset`); nothing else can change it.
    bundled: Value,
    capabilities: Value,
    // Held while the app wants the screen on; dropping it lets the screen sleep again.
    #[cfg(desktop)]
    awake: Option<keepawake::KeepAwake>,
}

// The capability each gated method belongs to: METHOD_CAPABILITY in src/bridge.tjs.
fn method_capability(method: &str) -> Option<&'static str> {
    match method {
        "awake.set" => Some("keepAwake"),
        "links.open" => Some("openExternal"),
        "share.open" => Some("share"),
        "reviews.request" | "reviews.open" => Some("reviews"),
        "tasks.schedule" | "tasks.cancel" | "tasks.info" | "tasks.due" | "tasks.done" => {
            Some("tasks")
        }
        "media.update" | "media.stop" | "playback.load" | "playback.play" | "playback.pause"
        | "playback.seek" | "playback.rate" | "playback.volume" | "playback.unload"
        | "playback.state" => Some("backgroundAudio"),
        "location.current" | "location.watch" | "location.stop" | "location.fixes" => {
            Some("location")
        }
        "files.info" | "files.list" | "files.read" | "files.write" | "files.remove" => {
            Some("files")
        }
        "settings.values" | "settings.set" => Some("settings"),
        "net.text" => Some("network"),
        "downloads.start" | "downloads.list" | "downloads.remove" => Some("downloads"),
        "appLinks.initial" => Some("appLinks"),
        "library.set" | "library.asked" | "library.answer" => Some("library"),
        "notifications.schedule"
        | "notifications.cancel"
        | "notifications.pending"
        | "notifications.opened" => Some("notifications"),
        _ => None,
    }
}

// Whether the config's openExternal entries allow this link. The page sends a link as a
// browser writes it, so anything that would resolve somewhere other than it reads is
// refused rather than normalised: a backslash, a user name, a `.` or `..` segment
// (percent-encoded or not), anything outside printable ASCII. Only https and mailto.
fn allowed_link(link: &str, entries: &[&str]) -> bool {
    if !link.chars().all(|c| c > ' ' && c < '\u{7f}') || link.contains('\\') {
        return false;
    }
    if link.starts_with("mailto:") {
        return entries.contains(&"mailto:");
    }
    let Some(rest) = link.strip_prefix("https://") else {
        return false;
    };
    let before_query = rest.split(['?', '#']).next().unwrap_or("");
    let Some(slash) = before_query.find('/') else {
        return false;
    };
    if slash == 0 || before_query[..slash].contains('@') {
        return false;
    }
    for segment in before_query[slash..].split('/') {
        let plain = segment.to_ascii_lowercase().replace("%2e", ".");
        if plain == "." || plain == ".." {
            return false;
        }
    }
    entries.iter().any(|e| *e != "mailto:" && link.starts_with(e))
}

// A download's address, and every address it is redirected to: allowed_link, and with
// cleartextMedia declared a plain http:// address on any host, held to allowed_link's rules.
// The same rule, line for line, as allowedMediaLink in src/config.tjs.
fn allowed_media_link(link: &str, entries: &[&str], cleartext: bool) -> bool {
    if cleartext {
        if let Some(rest) = link.strip_prefix("http://") {
            return allowed_link(&format!("https://{rest}"), &["https://"]);
        }
    }
    link.starts_with("https://") && allowed_link(link, entries)
}

// One plain file name: not empty, no leading dot, no separator, no control character.
// A name is never a path, whatever the page sends.
fn plain_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('.')
        && !name.contains(['/', '\\'])
        && !name.chars().any(|c| c < ' ' || c == '\u{7f}')
}

fn from_base64(text: &str) -> Option<Vec<u8>> {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.decode(text).ok()
}

// Checks what the page wants shared: text, an https link, or files with plain names and
// base64 data. The same refusals as the Swift shell.
fn check_share(args: &Value) -> Result<(), String> {
    let text = args.get("text").and_then(Value::as_str).unwrap_or("");
    let url = args.get("url").and_then(Value::as_str);
    if let Some(url) = url {
        if !url.starts_with("https://") {
            return Err(format!("share.open: url must be an https link (got \"{url}\")"));
        }
    }
    let empty = Vec::new();
    let files = args.get("files").and_then(Value::as_array).unwrap_or(&empty);
    for file in files {
        let name = file.get("name").and_then(Value::as_str).unwrap_or("");
        if !plain_name(name) {
            return Err("share.open: a file name must be a plain name, not a path".into());
        }
        let data = file.get("base64").and_then(Value::as_str);
        if data.and_then(from_base64).is_none() {
            return Err(format!("share.open: file \"{name}\" is not base64"));
        }
    }
    if text.is_empty() && url.is_none() && files.is_empty() {
        return Err("share.open: nothing to share".into());
    }
    Ok(())
}

// The contract report, for the runner: one line on stdout on the desktop. On Android it goes
// to logcat, where one entry holds about 4,000 bytes and a report is longer than that, so it
// is sent as ASCII in numbered parts (`…_PART 2/3 …`) that the runner joins (bin/android.ts).
#[cfg(debug_assertions)]
fn report_json(json: &str) {
    #[cfg(target_os = "android")]
    {
        use std::ffi::{c_char, CString};
        extern "C" {
            fn __android_log_write(prio: i32, tag: *const c_char, text: *const c_char) -> i32;
        }
        let log = |line: String| {
            let tag = CString::new("tosijs-native").unwrap();
            let text = CString::new(line).unwrap_or_default();
            // 4 is ANDROID_LOG_INFO
            unsafe { __android_log_write(4, tag.as_ptr(), text.as_ptr()) };
        };
        // JSON may escape any character, so the parts are plain ASCII and can be cut anywhere.
        let mut ascii = String::new();
        for unit in json.encode_utf16() {
            if unit < 0x80 {
                ascii.push(unit as u8 as char);
            } else {
                ascii.push_str(&format!("\\u{unit:04x}"));
            }
        }
        let parts: Vec<&str> = ascii
            .as_bytes()
            .chunks(3000)
            .map(|chunk| std::str::from_utf8(chunk).unwrap_or(""))
            .collect();
        for (i, part) in parts.iter().enumerate() {
            log(format!(
                "TOSIJS_NATIVE_CONTRACT_REPORT_PART {}/{} {part}",
                i + 1,
                parts.len()
            ));
        }
    }
    #[cfg(not(target_os = "android"))]
    println!("TOSIJS_NATIVE_CONTRACT_REPORT {json}");
}

impl Shell {
    fn load(path: PathBuf, bundled: Value) -> Shell {
        let data = fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
        Shell {
            path,
            data,
            due: None,
            capabilities: bundled.clone(),
            bundled,
            #[cfg(desktop)]
            awake: None,
        }
    }

    // The app's folder for `files.*`: private to the app, beside the save file.
    fn file(&self, method: &str, name: &str) -> Result<PathBuf, String> {
        if !plain_name(name) {
            return Err(format!("{method}: that is not a plain file name"));
        }
        Ok(self.path.with_file_name("files").join(name))
    }

    fn list_files(&self) -> Vec<Value> {
        let mut files: Vec<(String, u64, u64)> = fs::read_dir(self.path.with_file_name("files"))
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|entry| {
                let name = entry.file_name().into_string().ok()?;
                let meta = entry.metadata().ok()?;
                if !meta.is_file() || !plain_name(&name) {
                    return None;
                }
                let modified = meta
                    .modified()
                    .ok()
                    .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                    .map_or(0, |since| since.as_millis() as u64);
                Some((name, meta.len(), modified))
            })
            .collect();
        files.sort();
        files
            .into_iter()
            .map(|(name, size, modified)| json!({ "name": name, "size": size, "modified": modified }))
            .collect()
    }

    // Replaces the whole file, or leaves the old one: written beside it, then renamed.
    fn write_file(&self, method: &str, name: &str, bytes: &[u8]) -> Result<(), String> {
        let file = self.file(method, name)?;
        let dir = self.path.with_file_name("files");
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let tmp = dir.join(format!(".{name}.tmp"));
        fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
        fs::rename(&tmp, &file).map_err(|e| e.to_string())
    }

    fn declares(&self, capability: &str) -> bool {
        self.capabilities.get(capability).is_some()
    }

    // True when nobody is there to answer a sheet: a contract run (debug builds only).
    fn unattended(&self) -> bool {
        #[cfg(debug_assertions)]
        {
            let marker = self.path.with_file_name("contract");
            std::env::var("TOSIJS_NATIVE_CONTRACT").is_ok() || marker.exists()
        }
        #[cfg(not(debug_assertions))]
        false
    }

    // Keeps the screen awake, or lets it sleep again. Answers the state now in force.
    #[cfg(desktop)]
    fn keep_awake(&mut self, on: bool) -> bool {
        if !on {
            self.awake = None;
        } else if self.awake.is_none() {
            self.awake = keepawake::Builder::default()
                .display(true)
                .reason("tosijs-native: the app asked for the screen to stay on")
                .app_name("tosijs-native")
                .app_reverse_domain("net.tosijs.native")
                .create()
                .ok();
        }
        self.awake.is_some()
    }

    #[cfg(not(desktop))]
    fn keep_awake(&mut self, _on: bool) -> bool {
        false
    }

    // The declared capabilities this install really has.
    fn has(&mut self) -> Vec<&'static str> {
        let mut has = Vec::new();
        if self.declares("files") {
            has.push("files");
        }
        // Linux keeps the screen awake through the session's D-Bus services, which a
        // minimal session lacks: say so only if taking the lock works.
        #[cfg(desktop)]
        if self.declares("keepAwake") {
            let held = self.awake.is_some();
            if held || self.keep_awake(true) {
                has.push("keepAwake");
            }
            if !held {
                self.keep_awake(false);
            }
        }
        // No background runs on the desktop yet: the task runs while the app is open (catch-up
        // and the timer, in the page's API), which is the promise.
        if self.declares("tasks") {
            has.push("tasks");
        }
        // What the page may reach is the policy this shell was compiled with (tauri.conf.json's
        // csp, made from the config's `network` when the app is built).
        if self.declares("network") {
            has.push("network");
        }
        if self.declares("openExternal") {
            has.push("openExternal");
        }
        if self.declares("settings") {
            has.push("settings");
        }
        has
    }

    fn persist(&self) -> Result<(), String> {
        if let Some(dir) = self.path.parent() {
            fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let text = serde_json::to_string(&self.data).map_err(|e| e.to_string())?;
        // Write then rename, so a crash mid-write cannot leave a truncated save.
        let tmp = self.path.with_extension("json.tmp");
        fs::write(&tmp, text).map_err(|e| e.to_string())?;
        fs::rename(&tmp, &self.path).map_err(|e| e.to_string())
    }
}

fn target() -> &'static str {
    if cfg!(target_os = "macos") {
        "mac-direct"
    } else if cfg!(target_os = "android") {
        "android"
    } else if cfg!(target_os = "ios") {
        "ios"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else {
        "linux"
    }
}

// An event for the page (src/tauri.tjs listens). Tauri allows no '.' in an event name, so
// `store.changed` travels as `tosijs-native:store-changed`.
fn send(app: &AppHandle, event: &str, payload: Value) -> Result<(), String> {
    app.emit(&format!("tosijs-native:{}", event.replace('.', "-")), payload)
        .map_err(|e| e.to_string())
}

// The account rule of src/bridge.tjs (ACCOUNT_TOKEN): a UUID, written out (8-4-4-4-12 hex).
fn is_account_token(text: &str) -> bool {
    let parts: Vec<&str> = text.split('-').collect();
    parts.len() == 5
        && parts.iter().zip([8, 4, 4, 4, 12]).all(|(part, len)| {
            part.len() == len && part.chars().all(|c| c.is_ascii_hexdigit())
        })
}

fn arg<'a>(args: &'a Value, name: &str) -> Result<&'a str, String> {
    args.get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("missing string argument \"{name}\""))
}

#[tauri::command]
#[cfg_attr(not(debug_assertions), allow(unused_variables))]
fn bridge(
    method: String,
    args: Value,
    shell: State<'_, Mutex<Shell>>,
    app: AppHandle,
) -> Result<Value, String> {
    let mut shell = shell.lock().map_err(|e| e.to_string())?;
    if let Some(capability) = method_capability(&method) {
        if !shell.declares(capability) {
            return Err(format!(
                "{method}: \"{capability}\" is not declared in config.capabilities"
            ));
        }
    }
    match method.as_str() {
        "info" => Ok(json!({
            "target": target(),
            "shell": "tauri",
            "durability": "device",
            "capabilities": shell.has(),
            "headless": false,
        })),
        // No background audio or system media controls in this shell yet.
        "media.update" => {
            // No system media controls here, but the artwork rule holds as in every shell.
            if let Some(artwork) = args.get("artwork") {
                let link = artwork.as_str().unwrap_or("");
                let entries: Vec<&str> = shell.capabilities["network"]
                    .as_array()
                    .map(|list| list.iter().filter_map(Value::as_str).collect())
                    .unwrap_or_default();
                if !link.starts_with("https://") || !allowed_link(link, &entries) {
                    return Err(format!(
                        "media.update: artwork \"{link}\" is not an https address the config's network allows"
                    ));
                }
            }
            Ok(json!({ "status": "unavailable" }))
        }
        "media.stop" => Ok(json!({})),
        // No player of its own: the page plays, and media.audio() is an audio element here.
        "playback.load" | "playback.play" | "playback.pause" | "playback.seek" | "playback.rate"
        | "playback.volume" | "playback.unload" => Ok(json!({ "status": "unavailable" })),
        "playback.state" => Ok(json!({ "state": null })),
        // No location service yet (GeoClue on Linux, Windows.Devices.Geolocation): a declared
        // location is unavailable here, and nothing is ever kept for the page.
        "location.current" => Ok(json!({ "fix": null })),
        "location.watch" => {
            match args.get("distance").and_then(|d| d.as_f64()) {
                Some(distance) if distance >= 0.0 => Ok(json!({ "status": "unavailable" })),
                _ => Err("location.watch: distance is a number of metres, 0 or more".into()),
            }
        }
        "location.stop" => Ok(json!({})),
        "location.fixes" => Ok(json!({ "fixes": [] })),
        "tasks.schedule" => {
            let every = args
                .get("every")
                .and_then(Value::as_u64)
                .filter(|every| *every >= 15 * 60 * 1000)
                .ok_or("tasks.schedule: every is at least 15 minutes, in ms")?;
            shell.data.tasks.every = Some(every);
            shell.persist()?;
            Ok(json!({ "status": "foreground" }))
        }
        "tasks.cancel" => {
            shell.data.tasks.every = None;
            shell.persist()?;
            Ok(json!({}))
        }
        "tasks.info" => Ok(json!({
            "every": shell.data.tasks.every,
            "lastRun": shell.data.tasks.last_run,
        })),
        "tasks.due" => Ok(match shell.due.take() {
            Some(deadline) => json!({ "due": true, "deadline": deadline }),
            None => json!({ "due": false, "deadline": null }),
        }),
        "tasks.done" => {
            shell.due = None;
            shell.data.tasks.last_run = Some(now_ms());
            shell.persist()?;
            Ok(json!({}))
        }
        "products.owned" | "products.restore" => Ok(json!({ "owned": shell.data.owned })),
        "products.purchase" => {
            arg(&args, "productId")?;
            // The account a purchase is for: a UUID (src/bridge.tjs ACCOUNT_TOKEN), checked
            // before anything else, store or no store.
            match args.get("account") {
                None | Some(Value::Null) => {}
                Some(Value::String(account)) if is_account_token(account) => {}
                Some(other) => return Err(format!("products.purchase: account {other} is not a UUID")),
            }
            Ok(json!({ "status": "failed", "owned": shell.data.owned, "reason": "a direct build has no store" }))
        }
        // No store in this shell: no proofs.
        "products.proofs" => Ok(json!({ "proofs": [] })),
        // No store: nothing to price.
        "products.prices" => Ok(json!({ "prices": {} })),
        "products.manage" => {
            arg(&args, "productId")?;
            Ok(json!({ "opened": false }))
        }
        "achievements.unlocked" => Ok(json!({ "unlocked": shell.data.achievements })),
        "achievements.unlock" => {
            let id = arg(&args, "achievementId")?.to_string();
            if !shell.data.achievements.contains(&id) {
                shell.data.achievements.push(id);
                shell.persist()?;
            }
            Ok(json!({ "unlocked": shell.data.achievements }))
        }
        "store.get" => {
            let key = arg(&args, "key")?;
            Ok(json!({ "value": shell.data.saves.get(key) }))
        }
        "store.set" => {
            let key = arg(&args, "key")?.to_string();
            let value = arg(&args, "value")?.to_string();
            shell.data.saves.insert(key, value);
            shell.persist()?;
            Ok(json!({}))
        }
        "store.remove" => {
            let key = arg(&args, "key")?;
            shell.data.saves.remove(key);
            shell.persist()?;
            Ok(json!({}))
        }
        "store.keys" => Ok(json!({ "keys": shell.data.saves.keys().collect::<Vec<_>>() })),
        "splash.hide" => Ok(json!({})),
        // Nothing holds this app awake while it pauses, so there is nothing to release.
        "lifecycle.settled" => Ok(json!({})),
        "awake.set" => {
            let on = args
                .get("on")
                .and_then(Value::as_bool)
                .ok_or("awake.set: \"on\" must be true or false")?;
            Ok(json!({ "on": shell.keep_awake(on) }))
        }
        // No HTTP client in this shell yet: the address is checked as everywhere, and the
        // answer is that it cannot read (tosijs-native's net.text; reqwest would bring one).
        // No downloads in this shell yet; the address and the name are refused as everywhere.
        "downloads.start" => {
            let link = arg(&args, "url")?;
            let entries: Vec<&str> = shell.capabilities["network"]
                .as_array()
                .map(|list| list.iter().filter_map(Value::as_str).collect())
                .unwrap_or_default();
            let cleartext = shell.capabilities["cleartextMedia"].as_bool().unwrap_or(false);
            if !allowed_media_link(link, &entries, cleartext) {
                return Err(format!(
                    "downloads.start: \"{link}\" is not an address the config's network (or cleartextMedia) allows"
                ));
            }
            if !plain_name(arg(&args, "name")?) {
                return Err("downloads.start: that is not a plain file name".into());
            }
            Ok(json!({ "status": "unavailable" }))
        }
        "downloads.list" => Ok(json!({ "files": [] })),
        "downloads.remove" => {
            if !plain_name(arg(&args, "name")?) {
                return Err("downloads.remove: that is not a plain file name".into());
            }
            Ok(json!({}))
        }
        "net.text" => {
            let link = arg(&args, "url")?;
            let entries: Vec<&str> = shell.capabilities["network"]
                .as_array()
                .map(|list| list.iter().filter_map(Value::as_str).collect())
                .unwrap_or_default();
            if !link.starts_with("https://") || !allowed_link(link, &entries) {
                return Err(format!(
                    "net.text: \"{link}\" is not an https address the config's network allows"
                ));
            }
            Ok(json!({ "status": "unavailable" }))
        }
        "links.open" => {
            let link = arg(&args, "url")?;
            let entries: Vec<&str> = shell.capabilities["openExternal"]
                .as_array()
                .map(|list| list.iter().filter_map(Value::as_str).collect())
                .unwrap_or_default();
            if !allowed_link(link, &entries) {
                return Err(format!("links.open: \"{link}\" is not an allowed link"));
            }
            if !shell.unattended() {
                app.opener()
                    .open_url(link, None::<&str>)
                    .map_err(|e| format!("links.open: {e}"))?;
            }
            Ok(json!({}))
        }
        // No store to ask: an app sold directly has nowhere to be reviewed. Steam's own
        // review page is for a later shell.
        "reviews.request" => Ok(json!({ "status": "unavailable" })),
        "reviews.open" => Ok(json!({ "opened": false })),
        // No links open this shell's app yet (a desktop app's URL scheme, Android's App Links):
        // none launched it, and `has` leaves appLinks out.
        "appLinks.initial" => Ok(json!({ "url": null })),
        // Nothing here asks for what the page can play, and `has` says so.
        "library.set" | "library.answer" => Ok(json!({})),
        "library.asked" => Ok(json!({ "ask": null })),
        "share.open" => {
            check_share(&args)?;
            // No share sheet in this shell yet. Unattended, the checks are the answer.
            let status = if shell.unattended() { "cancelled" } else { "unavailable" };
            Ok(json!({ "status": status }))
        }
        // A permission method is gated by the permission it names. This shell has none of
        // them yet (the page's requests are all refused: see `run`), so a declared one is
        // `unavailable`, and there are no notifications to schedule.
        "permissions.query" | "permissions.request" | "permissions.settings" => {
            let name = arg(&args, "name")?;
            if !["camera", "location", "microphone", "motion", "notifications", "siri"].contains(&name) {
                return Err(format!("{method}: \"{name}\" is not a permission"));
            }
            if !shell.declares(name) {
                return Err(format!(
                    "{method}: \"{name}\" is not declared in config.capabilities"
                ));
            }
            // No permission here, and no settings page of it to open.
            if method == "permissions.settings" {
                return Ok(json!({ "opened": false }));
            }
            Ok(json!({ "state": "unavailable" }))
        }
        "notifications.schedule" => Ok(json!({ "status": "unavailable" })),
        "notifications.cancel" => Ok(json!({})),
        "notifications.pending" | "notifications.opened" => Ok(json!({ "ids": [] })),
        "files.info" => Ok(json!({ "kind": "private", "visible": false, "synced": false })),
        "files.list" => Ok(json!({ "files": shell.list_files() })),
        "files.read" => {
            let file = shell.file(&method, arg(&args, "name")?)?;
            if !file.is_file() {
                return Ok(json!({ "base64": null }));
            }
            use base64::Engine;
            let bytes = fs::read(&file).map_err(|e| e.to_string())?;
            Ok(json!({ "base64": base64::engine::general_purpose::STANDARD.encode(bytes) }))
        }
        "files.write" => {
            let name = arg(&args, "name")?;
            shell.file(&method, name)?;
            let bytes = from_base64(arg(&args, "base64")?)
                .ok_or_else(|| format!("files.write: \"{name}\" is not base64"))?;
            shell.write_file(&method, name, &bytes)?;
            Ok(json!({}))
        }
        "files.remove" => {
            let file = shell.file(&method, arg(&args, "name")?)?;
            if file.is_file() {
                fs::remove_file(&file).map_err(|e| e.to_string())?;
            }
            Ok(json!({}))
        }
        "settings.values" => {
            let kinds = setting_kinds(shell.capabilities.get("settings"));
            let values: serde_json::Map<String, Value> = shell
                .data
                .settings
                .iter()
                .filter(|(key, _)| kinds.contains_key(*key))
                .map(|(key, value)| (key.clone(), value.clone()))
                .collect();
            Ok(json!({ "values": values, "show": false }))
        }
        "settings.set" => {
            let key = arg(&args, "key")?.to_string();
            let kinds = setting_kinds(shell.capabilities.get("settings"));
            let kind = *kinds
                .get(&key)
                .ok_or_else(|| format!("settings.set: \"{key}\" is not a declared setting"))?;
            let value = args.get("value").cloned().unwrap_or(Value::Null);
            let fits = match kind {
                "toggle" => value.is_boolean(),
                "number" => value.is_number(),
                "choice" => value.is_string() || value.is_number(),
                _ => value.is_string(),
            };
            if !fits {
                return Err(format!("settings.set: that is the wrong kind of value for \"{key}\""));
            }
            shell.data.settings.insert(key, value);
            shell.persist()?;
            Ok(json!({}))
        }
        // The player changes a setting outside the page (as a system page would): no check.
        #[cfg(debug_assertions)]
        "debug.setting" => {
            let key = arg(&args, "key")?.to_string();
            match args.get("value") {
                Some(value) if !value.is_null() => shell.data.settings.insert(key.clone(), value.clone()),
                _ => shell.data.settings.remove(&key),
            };
            shell.persist()?;
            send(&app, "settings.changed", json!({ "keys": [key] }))?;
            Ok(json!({}))
        }
        // The system asks the app to show its settings.
        #[cfg(debug_assertions)]
        "debug.showSettings" => {
            send(&app, "settings.show", json!({}))?;
            Ok(json!({}))
        }
        // A file arrives in the folder from outside the app. Nothing watches this private
        // folder (nothing else can write to it), so the event is sent here.
        #[cfg(debug_assertions)]
        "debug.file" => {
            let name = arg(&args, "name")?;
            let bytes = from_base64(arg(&args, "base64")?).ok_or("debug.file: not base64")?;
            shell.write_file(&method, name, &bytes)?;
            send(&app, "files.changed", json!({}))?;
            Ok(json!({}))
        }
        #[cfg(debug_assertions)]
        // `try` names a button of the hello page to press at launch, so a capability can be
        // watched working without anyone tapping: an environment variable, or on Android
        // (which passes none) the contents of a `try` file beside the save file.
        "debug.mode" => {
            let tried = std::env::var("TOSIJS_NATIVE_TRY")
                .ok()
                .or_else(|| fs::read_to_string(shell.path.with_file_name("try")).ok())
                .map(|name| name.trim().to_string());
            // Which launch of a contract run this is (bin/contract-shell.ts).
            let session = std::env::var("TOSIJS_NATIVE_SESSION").ok();
            Ok(json!({ "contract": shell.unattended(), "try": tried, "session": session }))
        }
        #[cfg(debug_assertions)]
        "debug.reset" => {
            shell.data = Persisted::default();
            shell.due = None;
            shell.persist()?;
            shell.capabilities = match args.get("capabilities") {
                Some(capabilities) if capabilities.is_object() => capabilities.clone(),
                _ => shell.bundled.clone(),
            };
            // A fresh state removes only the contract's own files, never the player's.
            for file in shell.list_files() {
                let name = file["name"].as_str().unwrap_or("");
                if name.starts_with("contract-") {
                    let _ = fs::remove_file(shell.path.with_file_name("files").join(name));
                }
            }
            shell.keep_awake(false);
            Ok(json!({}))
        }
        // A save arrives as a cloud store would deliver it from another device.
        #[cfg(debug_assertions)]
        "debug.external" => {
            let key = arg(&args, "key")?.to_string();
            match args.get("value").and_then(Value::as_str) {
                Some(value) => shell.data.saves.insert(key.clone(), value.to_string()),
                None => shell.data.saves.remove(&key),
            };
            shell.persist()?;
            send(&app, "store.changed", json!({ "keys": [key] }))?;
            Ok(json!({}))
        }
        // Sends an event to the page the way the shell's own lifecycle does.
        #[cfg(debug_assertions)]
        "debug.emit" => {
            let event = arg(&args, "event")?;
            send(&app, event, args.get("payload").cloned().unwrap_or(json!({})))?;
            Ok(json!({}))
        }
        #[cfg(debug_assertions)]
        "debug.task" => {
            // The system wakes the app for a background run: the run waits for the page, and
            // the page is told.
            let deadline = args.get("deadline").and_then(Value::as_u64).ok_or("debug.task: deadline")?;
            shell.due = Some(deadline);
            send(&app, "task", json!({ "deadline": deadline }))?;
            Ok(json!({}))
        }
        #[cfg(debug_assertions)]
        "debug.report" => {
            let report = args.get("report").cloned().unwrap_or(Value::Null);
            report_json(&report.to_string());
            let failed = report
                .as_array()
                .map(|cases| cases.iter().any(|c| c["outcome"] == "failed"))
                .unwrap_or(true);
            app.exit(if failed { 1 } else { 0 });
            Ok(json!({}))
        }
        _ => Err(format!("unknown method \"{method}\"")),
    }
}

// The media type a file is served with, by its extension. Tauri names a file from its
// first bytes and a short list of extensions, and calls anything else an HTML page: a `.mjs`
// script would not run, and a model or a font would be served as a page. The same table as
// the other shells' (mediaTypes in Core.swift, TYPES in MainActivity.kt): keep them in
// step; the hello page checks a sample.
fn media_type(path: &str) -> Option<&'static str> {
    let (_, extension) = path.rsplit_once('.')?;
    Some(match extension.to_ascii_lowercase().as_str() {
        "html" => "text/html",
        "js" | "mjs" => "text/javascript",
        "css" => "text/css",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "txt" => "text/plain",
        "wasm" => "application/wasm",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "gif" => "image/gif",
        "ico" => "image/x-icon",
        "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg",
        "wav" => "audio/wav",
        "m4a" => "audio/mp4",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "glb" => "model/gltf-binary",
        "gltf" => "model/gltf+json",
        _ => return None,
    })
}

// What part of a file a Range header asks for: None for the whole file, Some(None) when it
// cannot be satisfied. One range, in bytes, as browsers send it (`bytes=0-99`, `bytes=100-`,
// `bytes=-100`); anything else is answered with the whole file, which a server may always
// do. The same rule as the Swift and Kotlin shells'.
fn byte_range(header: &str, size: usize) -> Option<Option<(usize, usize)>> {
    let spec = header.strip_prefix("bytes=")?;
    if spec.contains(',') {
        return None;
    }
    let (from, to) = spec.split_once('-')?;
    if from.is_empty() {
        return match to.parse::<usize>() {
            Ok(suffix) if suffix > 0 && size > 0 => {
                Some(Some((size.saturating_sub(suffix), size - 1)))
            }
            _ => Some(None),
        };
    }
    let first = from.parse::<usize>().ok()?;
    let last = if to.is_empty() { None } else { Some(to.parse::<usize>().ok()?) };
    if first >= size {
        return Some(None);
    }
    let last = last.unwrap_or(size - 1).min(size - 1);
    if last < first {
        None
    } else {
        Some(Some((first, last)))
    }
}

// Audio and video are read in pieces (a Range request): Tauri answers with the whole
// embedded file, so the piece asked for is cut from it here.
fn serve_range(
    request: &tauri::http::Request<Vec<u8>>,
    response: &mut tauri::http::Response<std::borrow::Cow<'static, [u8]>>,
) {
    use tauri::http::{header, HeaderValue, StatusCode};
    response
        .headers_mut()
        .insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    let Some(range) = request.headers().get(header::RANGE).and_then(|v| v.to_str().ok()) else {
        return;
    };
    if response.status() != StatusCode::OK {
        return;
    }
    let size = response.body().len();
    match byte_range(range, size) {
        None => {}
        Some(None) => {
            *response.status_mut() = StatusCode::RANGE_NOT_SATISFIABLE;
            *response.body_mut() = std::borrow::Cow::Owned(Vec::new());
            if let Ok(value) = HeaderValue::from_str(&format!("bytes */{size}")) {
                response.headers_mut().insert(header::CONTENT_RANGE, value);
            }
        }
        Some(Some((first, last))) => {
            let piece = response.body()[first..=last].to_vec();
            *response.status_mut() = StatusCode::PARTIAL_CONTENT;
            *response.body_mut() = std::borrow::Cow::Owned(piece);
            if let Ok(value) = HeaderValue::from_str(&format!("bytes {first}-{last}/{size}")) {
                response.headers_mut().insert(header::CONTENT_RANGE, value);
            }
            response.headers_mut().remove(header::CONTENT_LENGTH);
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Only for the bridge to call from Rust: the page gets none of its commands (the
        // capability file grants core:default alone), and it does not rewrite the page's links.
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        // Closed by default. Left alone, the macOS web view grants the page the camera and
        // microphone without asking (wry's delegate answers Grant when nobody else does), so
        // every request is refused here until the config can declare a device permission.
        .on_permission_request(|_, _| tauri::webview::PermissionResponse::Deny)
        // The window shows the app and nothing else: a link or a script cannot take it to
        // another site. Links the config allows leave through `links.open`.
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("tosijs-native-guard")
                .on_navigation(|_, url| {
                    url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost")
                })
                .build(),
        )
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            // No config among the assets means nothing is declared: closed by default.
            let bundled = app
                .asset_resolver()
                .get("tosijs-native.config.json".into())
                .and_then(|asset| serde_json::from_slice::<Value>(&asset.bytes).ok())
                .and_then(|config| config.get("capabilities").cloned())
                .filter(Value::is_object)
                .unwrap_or_else(|| json!({}));
            app.manage(Mutex::new(Shell::load(dir.join("tosijs-native.json"), bundled)));
            // The window is made here, not by Tauri from its config (`"create": false`), so
            // that every file the page asks for goes out as the type its name says.
            let window = app.config().app.windows.first().cloned().expect("a window in tauri.conf.json");
            tauri::WebviewWindowBuilder::from_config(app.handle(), &window)?
                .on_web_resource_request(|request, response| {
                    if let Some(kind) = media_type(request.uri().path()) {
                        response.headers_mut().insert(
                            tauri::http::header::CONTENT_TYPE,
                            tauri::http::HeaderValue::from_static(kind),
                        );
                    }
                    serve_range(&request, response);
                })
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![bridge])
        .run(tauri::generate_context!())
        .expect("tosijs-native shell failed to start");
}
