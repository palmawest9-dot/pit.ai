import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";

interface Props {
  value: string | null;
}

export function MaskedKey({ value }: Props) {
  const [visible, setVisible] = useState(false);
  if (!value) return <span className="text-xs text-white/20 italic">none</span>;
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-xs font-mono text-white/40">{visible ? value : value.replace(/./g, "•")}</span>
      <button onClick={() => setVisible(v => !v)} className="text-white/20 hover:text-white/50 transition-colors">
        {visible ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
      </button>
    </div>
  );
}
