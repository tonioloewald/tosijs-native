// 1. No commands (`&[]`): the page gets no `plugin:tosijs-android|...` permission to be granted.
// 2. `android_path`: copies Tauri's Kotlin API into android/.tauri and tells the app's
//    tauri-build where this Gradle library is.
// 3. A worked example of patching the app's own (generated, git-ignored) manifest from config:
//    `plugins.tosijs-android.vibrate: true` in tauri.conf.json adds the VIBRATE permission.
//    update_android_manifest writes a marked block and replaces it on the next run, so it is
//    idempotent; an empty block removes the permission again.
fn main() {
    tauri_plugin::Builder::new(&[]).android_path("android").build();

    let config = tauri_plugin::plugin_config::<serde_json::Value>("tosijs-android");
    let vibrate = config
        .as_ref()
        .and_then(|c| c.get("vibrate"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let block = if vibrate {
        "<uses-permission android:name=\"android.permission.VIBRATE\" />".to_string()
    } else {
        String::new()
    };
    // The CLI sets TAURI_ANDROID_PROJECT_PATH; without it this is a no-op (desktop builds).
    println!("cargo:rerun-if-env-changed=TAURI_ANDROID_PROJECT_PATH");
    if let Some(project) = std::env::var_os("TAURI_ANDROID_PROJECT_PATH") {
        // Without this, cargo would not re-run the script after gen/android is regenerated,
        // and the patch would be silently lost.
        let manifest = std::path::Path::new(&project).join("app/src/main/AndroidManifest.xml");
        println!("cargo:rerun-if-changed={}", manifest.display());
    }
    tauri_plugin::mobile::update_android_manifest("tosijs-android permissions", "manifest", block)
        .expect("failed to patch AndroidManifest.xml");
}
