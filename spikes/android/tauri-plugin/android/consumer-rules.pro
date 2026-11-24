# The plugin class is instantiated by name from Rust (register_android_plugin), and its
# @Command methods and @InvokeArg fields are found by reflection.
-keep class net.tosijs.shell.** { *; }
