interface Props {
  active: boolean;
  activeLabel?: string;
  inactiveLabel?: string;
}

export function StatusBadge({ active, activeLabel = "Active", inactiveLabel = "Inactive" }: Props) {
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full ${
      active ? "text-green-400 bg-green-500/10" : "text-white/30 bg-white/[0.04]"
    }`}>
      <span className={`w-1.5 h-1.5 rounded-full ${active ? "bg-green-400" : "bg-white/20"}`} />
      {active ? activeLabel : inactiveLabel}
    </span>
  );
}
