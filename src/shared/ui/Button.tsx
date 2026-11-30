import type { ButtonHTMLAttributes } from "react";
import { cn } from "../lib/cn";

type Variant = "primary" | "secondary" | "danger";

export default function Button({
  variant = "secondary",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  const styles: Record<Variant, string> = {
    primary:
      "bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)]",
    secondary:
      "bg-[var(--panel2)] text-[var(--text)] ring-1 ring-[var(--line)] hover:bg-[var(--hover)]",
    danger:
      "bg-[var(--danger-bg)] text-[var(--danger)] ring-1 ring-[var(--line)] hover:opacity-80",
  };
  return (
    <button
      className={cn(
        "rounded-md px-3 py-1.5 text-sm font-medium transition disabled:opacity-50",
        styles[variant],
        className,
      )}
      {...props}
    />
  );
}
