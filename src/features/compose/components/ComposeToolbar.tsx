import { save } from "@tauri-apps/plugin-dialog";
import { useToast } from "../../../app/providers";
import Button from "../../../shared/ui/Button";
import { bridgeApi } from "../../bridge/api";
import { platformApi } from "../../platform/api";
import { useComposeStore } from "../store";
import type { ExportFormat } from "../../bridge/types";

export default function ComposeToolbar() {
  const currentPageId = useComposeStore((s) => s.currentPageId);
  const { showError } = useToast();

  const exportAs = async (format: ExportFormat) => {
    if (!currentPageId) {
      showError("请先创建或选择一个页面");
      return;
    }
    const path = await save({
      defaultPath: format === "html" ? "clipcraft.html" : "clipcraft.pdf",
      filters: [
        {
          name: format === "html" ? "HTML 文档" : "PDF 打印源",
          extensions: [format === "html" ? "html" : "pdf"],
        },
      ],
    });
    if (!path) return;
    try {
      const written =
        format === "html"
          ? await bridgeApi.exportHtml(currentPageId, path)
          : await bridgeApi.exportPdf(currentPageId, path);
      window.alert(
        format === "html"
          ? `HTML 已导出：${written}`
          : `打印源已生成：${written}\n请在打开的页面中调用系统打印保存为 PDF。`,
      );
    } catch (error) {
      showError(String(error));
    }
  };

  return (
    <header className="flex items-center justify-between border-b border-[var(--line)] bg-[var(--panel)] px-5 py-3">
      <div className="flex items-center gap-3">
        <h1 className="text-lg font-semibold text-[var(--head)]">ClipCraft · 创作</h1>
        <Button onClick={() => void platformApi.openMain()}>返回素材库</Button>
      </div>
      <div className="flex items-center gap-2">
        <Button
          disabled={!currentPageId}
          onClick={() => {
            if (currentPageId) void bridgeApi.copyPageToClipboard(currentPageId);
          }}
        >
          复制页面文本
        </Button>
        <Button onClick={() => void exportAs("html")}>导出 HTML</Button>
        <Button variant="primary" onClick={() => void exportAs("pdf")}>
          导出 PDF
        </Button>
      </div>
    </header>
  );
}
