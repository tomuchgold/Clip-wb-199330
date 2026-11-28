import Button from "../../../shared/ui/Button";
import { useLibraryStore } from "../store";

export default function PinBar() {
  const { items, clear } = useLibraryStore();
  return (
    <div className="flex items-center gap-3 text-sm text-slate-500">
      <span>共 {items.length} 条素材</span>
      <Button variant="danger" onClick={() => void clear()}>
        清空素材库
      </Button>
    </div>
  );
}
