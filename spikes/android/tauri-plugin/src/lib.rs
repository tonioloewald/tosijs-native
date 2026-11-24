//! The Android half of the shell as a local Tauri plugin. The Kotlin class
//! (`android/src/main/java/net/tosijs/shell/ShellPlugin.kt`) is reached only from Rust:
//! this plugin registers no commands, so the page cannot invoke it.

use serde_json::Value;
use tauri::{
    plugin::{Builder, TauriPlugin},
    AppHandle, Manager, Runtime,
};

/// Managed state: `app.state::<TosijsAndroid<R>>()`.
pub struct TosijsAndroid<R: Runtime> {
    #[cfg(target_os = "android")]
    handle: tauri::plugin::PluginHandle<R>,
    #[cfg(not(target_os = "android"))]
    _runtime: std::marker::PhantomData<fn() -> R>,
}

impl<R: Runtime> TosijsAndroid<R> {
    /// Runs a Kotlin `@Command` and waits for its reply without blocking a thread.
    pub async fn call(&self, command: &str, args: Value) -> Result<Value, String> {
        #[cfg(target_os = "android")]
        {
            self.handle
                .run_mobile_plugin_async::<Value>(command, args)
                .await
                .map_err(|e| e.to_string())
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = args;
            Err(format!("{command}: Android only"))
        }
    }

    /// The same, blocking the calling thread until Kotlin replies (from the UI thread).
    pub fn call_blocking(&self, command: &str, args: Value) -> Result<Value, String> {
        #[cfg(target_os = "android")]
        {
            self.handle
                .run_mobile_plugin::<Value>(command, args)
                .map_err(|e| e.to_string())
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = args;
            Err(format!("{command}: Android only"))
        }
    }
}

/// `on_event` receives what Kotlin pushes (activity lifecycle), through a channel that Rust
/// creates and hands to Kotlin: again nothing the page has to register for.
pub fn init<R: Runtime, F>(on_event: F) -> TauriPlugin<R, Option<Value>>
where
    F: Fn(&AppHandle<R>, Value) + Send + Sync + 'static,
{
    // Config is `plugins.tosijs-android` in tauri.conf.json (read by build.rs); optional.
    Builder::<R, Option<Value>>::new("tosijs-android")
        // Android's WebView would load an external link in place of the app (and wry has
        // no new-window handling there), so a navigation off the app's own origin is
        // cancelled and handed to the system (ACTION_VIEW) instead.
        .on_navigation(|_webview, url| {
            let own = url.host_str() == Some("tauri.localhost")
                || matches!(url.scheme(), "tauri" | "about" | "data" | "blob");
            #[cfg(target_os = "android")]
            if !own {
                let app = _webview.app_handle().clone();
                let url = url.to_string();
                // Not a blocking call: this runs on the UI thread, which Kotlin answers on.
                tauri::async_runtime::spawn(async move {
                    let args = serde_json::json!({ "url": url });
                    let _ = app.state::<TosijsAndroid<R>>().call("openExternal", args).await;
                });
                return false;
            }
            let _ = own;
            true
        })
        .setup(move |app, _api| {
            #[cfg(target_os = "android")]
            {
                let handle = _api.register_android_plugin("net.tosijs.shell", "ShellPlugin")?;
                let app_handle = app.clone();
                let channel = tauri::ipc::Channel::<Value>::new(move |body| {
                    if let Ok(value) = body.deserialize::<Value>() {
                        on_event(&app_handle, value);
                    }
                    Ok(())
                });
                handle.run_mobile_plugin::<Value>("watch", serde_json::json!({ "handler": channel }))?;
                app.manage(TosijsAndroid { handle });
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = &on_event;
                app.manage(TosijsAndroid::<R> {
                    _runtime: std::marker::PhantomData,
                });
            }
            Ok(())
        })
        .build()
}
