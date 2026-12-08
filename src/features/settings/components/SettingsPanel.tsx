import { useEffect, useState } from "react";
import { useToast } from "../../../app/providers";
import Button from "../../../shared/ui/Button";
import AiSettingsDialog from "../../ai/AiSettingsDialog";
import { usePlatformStore } from "../../platform/store";
import { platformApi } from "../../platform/api";
import { settingsApi } from "../api";

const DEDUP_KEY = "capture.dedupWindowMs";

export default function SettingsPanel() {
  const { autostart, refresh, setAutostart } = usePlatformStore();
  const [windowMs, setWindowMs] = useState("1500");
  const [appInfo, setAppInfo] = useState<{ productName: string; version: string }>({
    productName: "clip199",
    version: "",
  });
  const [aiOpen, setAiOpen] = useState(false);
  const { showError } = useToast();

  useEffect(() => {
    void refresh();
    void settingsApi.get(DEDUP_KEY).then((value) => {
      if (value) setWindowMs(value);
    });
    void platformApi.appInfo().then(setAppInfo).catch(() => undefined);
  }, [refresh]);

  return (
    <div className="flex flex-wrap items-center gap-4 rounded-lg bg-[var(--panel)] px-4 py-3 text-sm shadow-sm">
      <span className="mr-auto font-semibold text-[var(--head)]">
        {appInfo.productName}
        {appInfo.version && (
          <span className="ml-1.5 text-xs font-normal text-[var(--dim)]">
            v{appInfo.version}
          </span>
        )}
      </span>
      <label className="flex items-center gap-2 text-[var(--muted)]">
        <input
          type="checkbox"
          checked={autostart}
          onChange={(e) => void setAutostart(e.target.checked).catch((e) => showError(String(e)))}
        />
        开机自启
      </label>
      <label className="flex items-center gap-2 text-[var(--muted)]">
        去重时间窗
        <input
          value={windowMs}
          onChange={(e) => setWindowMs(e.target.value)}
          className="w-20 rounded border border-[var(--line)] px-2 py-1"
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
      <Button onClick={() => setAiOpen(true)}>✦ AI 设置</Button>
      <AiSettingsDialog open={aiOpen} onClose={() => setAiOpen(false)} />
    </div>
  );
}
