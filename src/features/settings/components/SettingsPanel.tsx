import { useEffect, useState } from "react";
import { useToast } from "../../../app/providers";
import Button from "../../../shared/ui/Button";
import { usePlatformStore } from "../../platform/store";
import { settingsApi } from "../api";

const DEDUP_KEY = "capture.dedupWindowMs";

export default function SettingsPanel() {
  const { autostart, refresh, setAutostart } = usePlatformStore();
  const [windowMs, setWindowMs] = useState("1500");
  const { showError } = useToast();

  useEffect(() => {
    void refresh();
    void settingsApi.get(DEDUP_KEY).then((value) => {
      if (value) setWindowMs(value);
    });
  }, [refresh]);

  return (
    <div className="flex flex-wrap items-center gap-4 rounded-lg bg-white px-4 py-3 text-sm shadow-sm">
      <label className="flex items-center gap-2 text-slate-600">
        <input
          type="checkbox"
          checked={autostart}
          onChange={(e) => void setAutostart(e.target.checked).catch((e) => showError(String(e)))}
        />
        开机自启
      </label>
      <label className="flex items-center gap-2 text-slate-600">
        去重时间窗
        <input
          value={windowMs}
          onChange={(e) => setWindowMs(e.target.value)}
          className="w-20 rounded border border-slate-200 px-2 py-1"
        />
        ms
      </label>
      <Button
        onClick={() =>
          void settingsApi.set(DEDUP_KEY, windowMs).catch((e) => showError(String(e)))
        }
      >
        保存设置
      </Button>
    </div>
  );
}
