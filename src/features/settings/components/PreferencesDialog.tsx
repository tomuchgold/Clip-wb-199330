import { useEffect, useState } from "react";
import { useToast } from "../../../app/providers";
import Modal from "../../../shared/ui/Modal";
import { settingsApi } from "../api";

/** 原料是否跨会话保留：默认 "true"（写库、关掉软件再开仍在） */
const PERSIST_KEY = "library.persistRaw";

export default function PreferencesDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [persist, setPersist] = useState(true);
  const [msg, setMsg] = useState("");
  const { showError } = useToast();

  useEffect(() => {
    if (!open) return;
    setMsg("");
    void settingsApi
      .get(PERSIST_KEY)
      .then((v) => setPersist(v !== "false"))
      .catch((e) => showError(String(e)));
  }, [open, showError]);

  const toggle = async (next: boolean) => {
    setPersist(next);
    try {
      await settingsApi.set(PERSIST_KEY, next ? "true" : "false");
      setMsg(
        next
          ? "已开启：原料自动保存到本机，关掉软件再打开依然保留。"
          : "已关闭：下次启动软件时会清空当前原料（本次仍可正常使用）。",
      );
    } catch (e) {
      showError(String(e));
    }
  };

  return (
    <Modal open={open} title="设置" onClose={onClose}>
      <div className="flex flex-col gap-3 text-sm">
        <label className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-[var(--line)] p-3">
          <span className="flex flex-col gap-1">
            <span className="font-semibold text-[var(--head)]">保留原料</span>
            <span className="text-xs leading-relaxed text-[var(--dim)]">
              开启后，左侧捕获的原料会保存到本机数据库，关掉软件再打开依然在。关闭后，下次启动时清空历史原料。
            </span>
          </span>
          <input
            type="checkbox"
            checked={persist}
            onChange={(e) => void toggle(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0"
          />
        </label>
        <p className="text-xs text-[var(--dim)]">
          原料、页面、导出设置都存在应用数据目录，不会上传到任何服务器。
        </p>
        {msg && <p className="text-xs text-[var(--accent)]">{msg}</p>}
      </div>
    </Modal>
  );
}
