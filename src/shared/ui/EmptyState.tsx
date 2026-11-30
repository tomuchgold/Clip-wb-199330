export default function EmptyState({ text }: { text: string }) {
  return (
    <div className="flex h-40 items-center justify-center rounded-lg border border-dashed border-[var(--line)] text-sm text-[var(--dim)]">
      {text}
    </div>
  );
}
