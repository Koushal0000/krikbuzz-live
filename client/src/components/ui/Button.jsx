import { Loader2 } from 'lucide-react';

const VARIANT_CLASSES = {
  primary:
    'bg-[#2463DC] text-white hover:bg-[#1E54BF] active:bg-[#1947A3] border border-transparent shadow-[0_6px_18px_-8px_rgba(36,99,220,0.55)]',
  coral:
    'bg-[#FF795C] text-[#101C30] hover:bg-[#FF8C73] active:bg-[#F0674A] border border-transparent font-semibold',
  secondary:
    'bg-white/10 text-white hover:bg-white/16 border border-white/16',
  ghost:
    'bg-transparent text-white hover:bg-white/10 border border-transparent',
  ghostLight:
    'bg-transparent text-[#142238] hover:bg-[#F0F4FA] border border-[#DCE4EF]',
  danger:
    'bg-[#D63B47] text-white hover:bg-[#BD303B] border border-transparent',
};

const SIZE_CLASSES = {
  sm: 'h-9 px-3.5 text-xs',
  md: 'h-11 px-4.5 text-sm',
  lg: 'h-12 px-5 text-sm',
};

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  isLoading = false,
  disabled = false,
  type = 'button',
  className = '',
  ...props
}) {
  return (
    <button
      type={type}
      disabled={disabled || isLoading}
      className={`inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-all duration-150 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
        VARIANT_CLASSES[variant] || VARIANT_CLASSES.primary
      } ${SIZE_CLASSES[size] || SIZE_CLASSES.md} ${className}`}
      {...props}
    >
      {isLoading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}
