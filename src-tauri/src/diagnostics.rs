//! 启动诊断日志。
//!
//! Windows release 构建使用 `windows_subsystem = "windows"`，会吞掉 stderr 和 panic 输出，
//! 一旦启动失败用户只能看到“闪退”。这里把 panic 与启动关键步骤写到固定日志文件，
//! 路径：Windows `%APPDATA%\clip199\diagnostics.log`，Linux/macOS `~/.local/share/clip199/diagnostics.log`。

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::OnceLock;

static LOG_FILE: OnceLock<PathBuf> = OnceLock::new();

fn log_file() -> &'static PathBuf {
    LOG_FILE.get_or_init(|| {
        #[cfg(windows)]
        let base = std::env::var_os("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(std::env::temp_dir);
        #[cfg(not(windows))]
        let base = std::env::var_os("HOME")
            .map(|h| PathBuf::from(h).join(".local").join("share"))
            .unwrap_or_else(std::env::temp_dir);
        base.join("clip199").join("diagnostics.log")
    })
}

/// 追加一行带时间戳的日志，同时输出到 stderr（开发调试时可见）。
pub fn log(msg: impl AsRef<str>) {
    let line = format!(
        "[{}] {}\n",
        chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f"),
        msg.as_ref()
    );
    if let Some(parent) = log_file().parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(mut f) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_file())
    {
        let _ = f.write_all(line.as_bytes());
    }
    eprint!("{line}");
}

/// 日志文件路径，供界面展示给用户。
pub fn log_path() -> PathBuf {
    log_file().clone()
}

/// 安装 panic hook：任何 panic 都先写入日志再交给默认处理。
pub fn install_panic_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        log(format!("!!! PANIC: {info}"));
        previous(info);
    }));
}
