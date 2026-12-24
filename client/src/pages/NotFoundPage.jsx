import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { StadiumBackdrop } from '../components/cricket/StadiumBackdrop.jsx';
import { BrandMark } from '../components/ui/BrandMark.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';

export function NotFoundPage() {
  useDocumentTitle('Page not found');

  return (
    <div className="relative min-h-screen flex flex-col overflow-hidden bg-[#101C30] text-white px-4 py-6 sm:px-8">
      <StadiumBackdrop className="absolute inset-0 h-full w-full opacity-55" />
      <div aria-hidden="true" className="scoreboard-scrim absolute inset-0" />

      <div className="relative z-10 mx-auto w-full max-w-6xl">
        <Link to="/" aria-label="Krikbuzz Live home">
          <BrandMark compact />
        </Link>
      </div>

      <main className="relative z-10 mx-auto my-auto flex max-w-md flex-col items-center py-12 text-center">
        <svg
          width="96"
          height="68"
          viewBox="0 0 96 68"
          fill="none"
          aria-hidden="true"
          className="mb-6"
        >
          <line x1="16" y1="58" x2="80" y2="58" stroke="#DCE8FC" strokeOpacity="0.3" strokeWidth="2" strokeLinecap="round" />
          <line x1="33" y1="22" x2="33" y2="57" stroke="#FFFFFF" strokeWidth="4" strokeLinecap="round" />
          <line x1="48" y1="18" x2="48" y2="57" stroke="#FFFFFF" strokeWidth="4" strokeLinecap="round" />
          <line x1="63" y1="22" x2="68" y2="57" stroke="#FF795C" strokeWidth="4" strokeLinecap="round" />
          <line x1="27" y1="13" x2="42" y2="10" stroke="#3878F2" strokeWidth="3.2" strokeLinecap="round" />
          <line x1="57" y1="9" x2="74" y2="16" stroke="#3878F2" strokeWidth="3.2" strokeLinecap="round" />
        </svg>

        <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#FF9B85]">
          Clean bowled
        </p>
        <h1 className="mt-1 font-display text-[84px] font-extrabold leading-none tracking-[-0.04em] text-white tabular-nums">
          404
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-[#D2DFEF]">
          That delivery missed the pitch. The page you are looking for does not exist or has
          been moved.
        </p>

        <Link
          to="/"
          className="mt-8 inline-flex h-11 items-center gap-2 rounded-full bg-[#2463DC] px-6 text-sm font-semibold text-white hover:bg-[#1E54BF] transition-colors"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Return to Match Centre</span>
        </Link>
      </main>

      <div className="relative z-10 h-6" />
    </div>
  );
}
