import { cmd } from "../../shared/lib/ipc";

export const platformApi = {
  openMain: () => cmd<void>("platform_open_main"),
  openMonitor: () => cmd<void>("platform_open_monitor"),
  hideMonitor: () => cmd<void>("platform_hide_monitor"),
  toggleMonitorOntop: () => cmd<boolean>("platform_toggle_monitor_ontop"),
  autostartStatus: () => cmd<boolean>("platform_autostart_status"),
  setAutostart: (enabled: boolean) =>
    cmd<void>("platform_autostart_enable", { enabled }),
  quit: () => cmd<void>("platform_quit"),
  openUrl: (url: string) => cmd<void>("platform_open_url", { url }),
  appInfo: () =>
    cmd<{ name: string; productName: string; version: string }>("platform_app_info"),
};
