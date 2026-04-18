interface Props {
  title: string;
  description?: string;
  children: React.ReactNode;
}

export function FormSection({ title, description, children }: Props) {
  return (
    <div className="border-t border-white/[0.06] pt-4 first:border-0 first:pt-0">
      <div className="mb-3">
        <p className="text-xs font-semibold text-white/60 uppercase tracking-wider">{title}</p>
        {description && <p className="text-[11px] text-white/30 mt-0.5">{description}</p>}
      </div>
      <div className="space-y-3">{children}</div>
    </div>
  );
}
