#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // 尽早安装 panic hook，确保 release 下“闪退”也能留下日志。
    clipcraft_lib::diagnostics::install_panic_hook();
    clipcraft_lib::diagnostics::log("=== clip199 启动 ===");
    clipcraft_lib::run()
}
