import { useState } from "react";
import { useToast } from "../../../app/providers";
import Modal from "../../../shared/ui/Modal";
import { libraryApi } from "../../library/api";

export default function PreferencesDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [msg, setMsg] = useState("");
  const { showError } = useToast();

  const clearAll = async () => {
    try {
      const n = await libraryApi.clear();
      setMsg(`已清空 ${n} 条原料（不影响已插入文档的块）`);
      setConfirmClear(false);
    } catch (e) {
      showError(String(e));
    }
  };

  return (
    <Modal open={open} title="设置" onClose={onClose}>
      <div className="flex flex-col gap-3 text-sm">
        <div className="rounded-lg border border-[var(--line)] p-3">
          <div className="mb-1 font-semibold text-[var(--head)]">原料保存</div>
          <p className="text-xs leading-relaxed text-[var(--dim)]">
            捕获的原料会自动保存到本机数据库，关掉软件或关机重启后依然保留。原料、页面、导出设置都存在应用数据目录，不会上传任何服务器。
          </p>
          <p className="mt-2 text-xs text-[var(--green)]">● 自动保存始终开启（无需设置，不会自动清空）</p>
        </div>

        <div className="rounded-lg border border-[var(--line)] p-3">
          <div className="mb-1 font-semibold text-[var(--head)]">清空原料</div>
          <p className="mb-2 text-xs leading-relaxed text-[var(--dim)]">
            手动清空左侧所有原料。已插入文档的内容不受影响，此操作不可撤销。
          </p>
          {!confirmClear ? (
            <button
              onClick={() => setConfirmClear(true)}
              className="rounded-md border border-[var(--line)] px-3 py-1.5 text-xs text-[var(--muted)] transition hover:border-[var(--danger)] hover:text-[var(--danger)]"
            >
              清空全部原料…
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                onClick={() => void clearAll()}
                className="rounded-md bg-[var(--danger)] px-3 py-1.5 text-xs text-white"
              >
                确认清空
              </button>
              <button
                onClick={() => setConfirmClear(false)}
                className="rounded-md border border-[var(--line)] px-3 py-1.5 text-xs"
              >
                取消
              </button>
            </div>
          )}
        </div>

        {msg && <p className="text-xs text-[var(--accent)]">{msg}</p>}
      </div>
    </Modal>
  );
}
