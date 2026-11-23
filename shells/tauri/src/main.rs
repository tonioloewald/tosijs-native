// The desktop binary; the shell itself is the library (src/lib.rs), shared with mobile.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tosijs_native_shell_lib::run()
}
