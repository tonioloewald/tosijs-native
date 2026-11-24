// No commands: the page gets nothing from this plugin. It is called from Rust only.
const COMMANDS: &[&str] = &[];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).android_path("android").build();
}
