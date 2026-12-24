/**
 * Original geometric shield crests using Arctic Blue & Coral accents only.
 */
export function TeamCrest({ code, accent = '#3878F2', variant = 'royal', size = 'md' }) {
  const dimension =
    size === 'sm' ? 'h-10 w-10' : size === 'lg' ? 'h-13 w-13 sm:h-15 sm:w-15' : 'h-12 w-12';

  return (
    <div
      className={`relative flex shrink-0 items-center justify-center ${dimension}`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 64 64"
        fill="none"
        className="h-full w-full drop-shadow-[0_6px_14px_rgba(0,0,0,0.3)]"
      >
        <defs>
          <linearGradient id={`arcticCrestBg-${code}`} x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor={variant === 'royal' ? '#203B60' : '#183354'} />
            <stop offset="100%" stopColor="#101C30" />
          </linearGradient>
        </defs>

        <path
          d="M32 4L56 13.5V30.5C56 44.8 45.6 54.4 32 60C18.4 54.4 8 44.8 8 30.5V13.5L32 4Z"
          fill={`url(#arcticCrestBg-${code})`}
          stroke={accent}
          strokeOpacity="0.88"
          strokeWidth="2.2"
        />

        {variant === 'royal' ? (
          <path
            d="M20 26L25.5 18L32 23.5L38.5 18L44 26L41.5 31H22.5L20 26Z"
            fill="#DCE8FC"
          />
        ) : (
          <path
            d="M35 15L22 33H31.5L28 45L42 26H32.5L35 15Z"
            fill="#FF795C"
          />
        )}

        <text
          x="32"
          y={variant === 'royal' ? '45' : '49'}
          textAnchor="middle"
          fill="#FFFFFF"
          fontFamily="Plus Jakarta Sans, sans-serif"
          fontSize="11.5"
          fontWeight="800"
          letterSpacing="0.06em"
        >
          {code}
        </text>
      </svg>
    </div>
  );
}
