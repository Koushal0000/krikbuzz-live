const LIGHT_STYLES = {
  dot: 'bg-[#F0F4FA] text-[#52647D] border-[#DCE4EF]',
  run: 'bg-[#DCE8FC]/70 text-[#142943] border-[#C1D5F5]',
  extra: 'bg-[#EBF2FC] text-[#142943] border-[#8FB2EE]',
  four: 'bg-[#2463DC] text-white border-[#2463DC]',
  six: 'bg-[#FF795C] text-[#101C30] border-[#F0674A] font-extrabold',
  wicket: 'bg-[#D63B47] text-white border-[#BD303B]',
};

const DARK_STYLES = {
  dot: 'bg-white/10 text-[#C8D6E8] border-white/16',
  run: 'bg-[#DCE8FC]/18 text-white border-[#DCE8FC]/30',
  extra: 'bg-[#203B60] text-[#DCE8FC] border-[#7CA8FF]/50',
  four: 'bg-[#3878F2] text-white border-[#6EA1FF]/60',
  six: 'bg-[#FF795C] text-[#101C30] border-[#FF9B85]/70 font-extrabold',
  wicket: 'bg-[#D63B47] text-white border-[#F07A83]/60',
};

const SPOKEN_LABELS = {
  dot: 'Dot ball',
  run: 'Runs scored',
  extra: 'Extra delivery',
  four: 'Boundary four',
  six: 'Maximum six',
  wicket: 'Wicket',
};

export function DeliveryBadge({
  label,
  spoken,
  type = 'run',
  onLight = true,
  size = 'md',
}) {
  const palette = onLight ? LIGHT_STYLES : DARK_STYLES;
  const sizeClass =
    size === 'sm' ? 'h-8 min-w-[32px] px-1 text-[12px] rounded-full' : 'h-9 min-w-[36px] px-1 text-[13px] rounded-full';

  return (
    <span
      role="img"
      aria-label={spoken || `${SPOKEN_LABELS[type] || 'Delivery'}: ${label}`}
      className={`inline-flex shrink-0 items-center justify-center border font-display font-bold leading-none tabular-nums ${sizeClass} ${
        palette[type] || palette.run
      }`}
    >
      {label}
    </span>
  );
}
