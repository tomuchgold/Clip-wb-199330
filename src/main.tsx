import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { Providers } from "./app/providers";
import { initTheme } from "./features/workspace/theme";
import "./styles/index.css";

// 首帧前定好主题，避免暗色主题下闪一下白屏
initTheme();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Providers>
      <App />
    </Providers>
  </React.StrictMode>,
);
