import { useEffect, useState } from "react";

export default function TextBlock({
  text,
  onCommit,
}: {
  text: string | null;
  onCommit: (value: string) => void;
}) {
  const [value, setValue] = useState(text ?? "");

  useEffect(() => {
    setValue(text ?? "");
  }, [text]);

  return (
    <textarea
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => {
        if (value !== text) onCommit(value);
      }}
      rows={Math.max(2, Math.min(16, value.split("\n").length))}
      className="w-full resize-y rounded-md border border-transparent bg-transparent p-2 text-base leading-7 text-slate-800 outline-none focus:border-sky-300 focus:bg-white"
      placeholder="输入内容…"
    />
  );
}
