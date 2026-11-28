import { convertFileSrc } from "@tauri-apps/api/core";

export default function ImageBlock({ path }: { path: string | null }) {
  if (!path) return <div className="text-sm text-slate-400">图片资源缺失</div>;
  return (
    <img
      src={convertFileSrc(path)}
      alt="页面图片"
      className="max-h-[520px] w-full rounded-md border border-slate-200 object-contain"
    />
  );
}
