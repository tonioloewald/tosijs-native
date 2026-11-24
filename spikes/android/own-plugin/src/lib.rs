// The Rust half: registers the Kotlin class and exposes it to the shell's bridge command.
use serde_json::Value;
use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime,
};

pub struct Own<R: Runtime>(#[cfg(target_os = "android")] tauri::plugin::PluginHandle<R>, std::marker::PhantomData<fn() -> R>);

impl<R: Runtime> Own<R> {
    /// The notification tap that launched or resumed the activity, once: `{ tap: {...} | null }`.
    pub fn take_tap(&self) -> Result<Value, String> {
        #[cfg(target_os = "android")]
        return self.0.run_mobile_plugin::<Value>("takeTap", ()).map_err(|e| e.to_string());
        #[cfg(not(target_os = "android"))]
        Ok(serde_json::json!({ "tap": null }))
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("spike-own")
        .setup(|app, _api| {
            #[cfg(target_os = "android")]
            let own = Own(_api.register_android_plugin("net.tosijs.spike.own", "OwnPlugin")?, std::marker::PhantomData);
            #[cfg(not(target_os = "android"))]
            let own = Own::<R>(std::marker::PhantomData);
            app.manage(own);
            Ok(())
        })
        .build()
}
