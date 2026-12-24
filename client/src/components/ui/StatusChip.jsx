const TONE_CLASSES = {
  preview: 'bg-[#DCE8FC] text-[#142943] border-[#B8CEF5]',
  blue: 'bg-[#3878F2]/18 text-[#DCE8FC] border-[#3878F2]/35',
  lightPreview: 'bg-[#F0F4FA] text-[#203B60] border-[#DCE4EF]',
  neutral: 'bg-white/10 text-[#C8D6E8] border-white/16',
  admin: 'bg-[#FF795C]/18 text-[#FFC0B2] border-[#FF795C]/40',
  coral: 'bg-[#D63B47]/18 text-[#FFC2C7] border-[#D63B47]/40',
};

export function StatusChip({ children, tone = 'neutral', className = '' }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-bold tracking-[0.06em] uppercase ${
        TONE_CLASSES[tone] || TONE_CLASSES.neutral
      } ${className}`}
    >
      {children}
    </span>
  );
}
