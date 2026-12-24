import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AuthEditorialArtwork } from '../cricket/AuthEditorialArtwork.jsx';
import { BrandMark } from '../ui/BrandMark.jsx';

/**
 * Split editorial layout for Login & Signup in Arctic Blue & Coral.
 * Left: Midnight Navy & Atlantic Blue cricket artwork panel.
 * Right: Clean Snow White form canvas.
 */
export function AuthLayout({
  panelHeadline,
  panelSubcopy,
  eyebrow,
  title,
  subtitle,
  children,
  footer,
}) {
  return (
    <div className="min-h-screen bg-[#F0F4FA] lg:grid lg:grid-cols-12">
      {/* Desktop Atmospheric Navy/Blue Panel */}
      <aside className="relative hidden lg:col-span-6 lg:flex lg:flex-col lg:justify-between overflow-hidden bg-[#101C30] p-10 xl:p-14">
        <div className="pointer-events-none absolute inset-0">
          <AuthEditorialArtwork className="scale-105 translate-x-6 translate-y-2 opacity-95" />
        </div>
        <div aria-hidden="true" className="auth-visual-scrim pointer-events-none absolute inset-0" />

        <div className="relative z-10 flex items-center justify-between">
          <Link to="/" aria-label="Return to Krikbuzz Live Match Centre">
            <BrandMark showTagline />
          </Link>
        </div>

        <div className="relative z-10 mt-auto max-w-md space-y-3.5">
          <div className="h-[3px] w-12 rounded-full bg-[#FF795C]" aria-hidden="true" />
          <h2 className="font-display text-[40px] font-extrabold leading-[1.08] tracking-[-0.03em] text-white xl:text-[46px]">
            {panelHeadline}
          </h2>
          <p className="text-[15px] leading-relaxed text-[#D2DFEF]">
            {panelSubcopy}
          </p>
        </div>
      </aside>

      {/* Snow White Form Canvas */}
      <main className="flex min-h-screen flex-col justify-between bg-white text-[#142238] lg:col-span-6">
        {/* Compact Mobile Brand Banner */}
        <div className="relative overflow-hidden bg-[#142943] px-5 pt-5 pb-6 text-white lg:hidden">
          <div className="pointer-events-none absolute -right-14 -top-10 h-56 w-56 opacity-60">
            <AuthEditorialArtwork />
          </div>
          <div aria-hidden="true" className="auth-visual-scrim pointer-events-none absolute inset-0" />

          <div className="relative z-10 flex items-center justify-between">
            <Link to="/" aria-label="Krikbuzz Live home">
              <BrandMark compact />
            </Link>
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 rounded-full border border-white/18 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Match Centre</span>
            </Link>
          </div>

          <div className="relative z-10 mt-5 space-y-2">
            <div className="h-[3px] w-9 rounded-full bg-[#FF795C]" aria-hidden="true" />
            <p className="font-display text-[26px] font-extrabold leading-tight tracking-[-0.02em] text-white">
              {panelHeadline}
            </p>
          </div>
        </div>

        {/* Desktop Back Link */}
        <div className="hidden lg:flex items-center justify-end px-12 pt-8">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#52647D] hover:text-[#142238] transition-colors"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to Match Centre</span>
          </Link>
        </div>

        {/* Centered Form */}
        <div className="mx-auto w-full max-w-[420px] flex-1 px-5 py-7 sm:px-8 lg:flex lg:flex-col lg:justify-center lg:px-8 lg:py-6">
          <div className="mb-6 space-y-1.5">
            {eyebrow && (
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#2463DC]">
                {eyebrow}
              </p>
            )}
            <h1 className="font-display text-[30px] font-extrabold leading-tight tracking-[-0.025em] text-[#142238]">
              {title}
            </h1>
            <p className="text-sm leading-relaxed text-[#52647D]">{subtitle}</p>
          </div>

          {children}

          {footer && (
            <div className="mt-6 border-t border-[#DCE4EF] pt-5 text-center text-sm text-[#52647D]">
              {footer}
            </div>
          )}
        </div>

        <p className="px-5 pb-6 text-center text-xs text-[#52647D] lg:px-12 lg:pb-8 lg:text-left">
          Krikbuzz Live · Every ball. Every moment.
        </p>
      </main>
    </div>
  );
}
