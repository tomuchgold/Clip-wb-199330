import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";
import Router from "./app/router";
import MonitorWindow from "./features/monitor/MonitorWindow";

export default function App() {
  const [label, setLabel] = useState<string>("main");

  useEffect(() => {
    try {
      // Tauri 2 里 getCurrentWindow().label 是同步字符串属性
      setLabel(getCurrentWindow().label);
    } catch {
      // 浏览器预览（非 Tauri）环境下按主窗口渲染
      setLabel("main");
    }
  }, []);

  return label === "monitor" ? <MonitorWindow /> : <Router />;
}
