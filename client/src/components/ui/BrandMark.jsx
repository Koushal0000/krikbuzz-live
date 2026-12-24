/**
 * Original Krikbuzz Live brand symbol & Plus Jakarta Sans wordmark.
 * Arctic Blue & Coral palette: white seam sphere, electric blue pitch line,
 * and subtle sunset coral stitch accent.
 */
export function BrandMark({ compact = false, onLight = false, showTagline = false }) {
  const size = compact ? 28 : 34;

  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect width="32" height="32" rx="8" fill="#101C30" />
        <rect
          x="0.75"
          y="0.75"
          width="30.5"
          height="30.5"
          rx="7.25"
          stroke={onLight ? '#203B60' : '#3878F2'}
          strokeOpacity={onLight ? '0.3' : '0.5'}
          strokeWidth="1.25"
        />
        <path
          d="M9.5 23L22.5 9"
          stroke="#3878F2"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <circle
          cx="16"
          cy="16"
          r="8.25"
          stroke="#FFFFFF"
          strokeOpacity="0.94"
          strokeWidth="1.75"
        />
        <path
          d="M10.4 10.6C13.6 13.8 18.4 18.6 21.6 21.8"
          stroke="#FF795C"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeDasharray="2.2 2.2"
        />
      </svg>

      <span className="flex flex-col leading-none">
        <span className="flex items-baseline gap-1.5">
          <span
            className={`font-brand font-extrabold tracking-[-0.03em] ${
              compact ? 'text-[17px]' : 'text-[19px]'
            } ${onLight ? 'text-[#142238]' : 'text-white'}`}
          >
            Krikbuzz
          </span>
          <span
            className={`font-brand text-[10px] font-bold uppercase tracking-[0.18em] ${
              onLight ? 'text-[#C9462B]' : 'text-[#FF795C]'
            }`}
          >
            Live
          </span>
        </span>
        {showTagline && (
          <span
            className={`mt-1 text-[11px] font-medium ${
              onLight ? 'text-[#52647D]' : 'text-[#B5C6DC]'
            }`}
          >
            Every ball. Every moment.
          </span>
        )}
      </span>
    </span>
  );
}
