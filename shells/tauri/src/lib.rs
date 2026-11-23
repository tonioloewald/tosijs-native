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
use tauri::{AppHandle, Manager, State};

#[derive(Default, Serialize, Deserialize)]
struct Persisted {
    saves: BTreeMap<String, String>,
    owned: Vec<String>,
    achievements: Vec<String>,
}

struct Shell {
    path: PathBuf,
    data: Persisted,
}

// One line the contract runner looks for: stdout on desktop, logcat on Android.
#[cfg(debug_assertions)]
fn report_line(line: &str) {
    #[cfg(target_os = "android")]
    {
        use std::ffi::{c_char, CString};
        extern "C" {
            fn __android_log_write(prio: i32, tag: *const c_char, text: *const c_char) -> i32;
        }
        let tag = CString::new("tosijs-native").unwrap();
        let text = CString::new(line).unwrap_or_default();
        // 4 is ANDROID_LOG_INFO
        unsafe { __android_log_write(4, tag.as_ptr(), text.as_ptr()) };
    }
    #[cfg(not(target_os = "android"))]
    println!("{line}");
}

impl Shell {
    fn load(path: PathBuf) -> Shell {
        let data = fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
        Shell { path, data }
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
    match method.as_str() {
        "info" => Ok(json!({ "target": target(), "shell": "tauri", "durability": "device" })),
        "products.owned" | "products.restore" => Ok(json!({ "owned": shell.data.owned })),
        "products.purchase" => {
            arg(&args, "productId")?;
            Ok(json!({ "status": "failed", "owned": shell.data.owned }))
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
        #[cfg(debug_assertions)]
        "debug.mode" => {
            let marker = shell.path.with_file_name("contract");
            let contract = std::env::var("TOSIJS_NATIVE_CONTRACT").is_ok() || marker.exists();
            Ok(json!({ "contract": contract }))
        }
        #[cfg(debug_assertions)]
        "debug.reset" => {
            shell.data = Persisted::default();
            shell.persist()?;
            Ok(json!({}))
        }
        #[cfg(debug_assertions)]
        "debug.report" => {
            let report = args.get("report").cloned().unwrap_or(Value::Null);
            report_line(&format!("TOSIJS_NATIVE_CONTRACT_REPORT {report}"));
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            app.manage(Mutex::new(Shell::load(dir.join("tosijs-native.json"))));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![bridge])
        .run(tauri::generate_context!())
        .expect("tosijs-native shell failed to start");
}
