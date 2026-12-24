/**
 * Editorial Arctic Blue & Coral cricket artwork for Login & Signup split panels.
 * Sculpted deep-ocean cricket ball with Sunset Coral stitched seam over clean
 * architectural stump silhouettes and flight arcs.
 */
export function AuthEditorialArtwork({ className = '' }) {
  return (
    <svg
      viewBox="0 0 520 560"
      fill="none"
      aria-hidden="true"
      className={`h-full w-full select-none ${className}`}
    >
      <defs>
        <radialGradient id="arcticBallSphere" cx="34%" cy="28%" r="72%">
          <stop offset="0%" stopColor="#4F8CFF" />
          <stop offset="30%" stopColor="#204680" />
          <stop offset="68%" stopColor="#142943" />
          <stop offset="100%" stopColor="#0C1626" />
        </radialGradient>

        <radialGradient id="arcticBallRimCoral" cx="78%" cy="22%" r="54%">
          <stop offset="0%" stopColor="#FF795C" stopOpacity="0.52" />
          <stop offset="48%" stopColor="#FF795C" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#FF795C" stopOpacity="0" />
        </radialGradient>

        <radialGradient id="arcticAmbientAura" cx="56%" cy="44%" r="52%">
          <stop offset="0%" stopColor="#3878F2" stopOpacity="0.4" />
          <stop offset="55%" stopColor="#203B60" stopOpacity="0.2" />
          <stop offset="100%" stopColor="#101C30" stopOpacity="0" />
        </radialGradient>

        <linearGradient id="arcticStumpShade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#DCE8FC" stopOpacity="0.52" />
          <stop offset="55%" stopColor="#3878F2" stopOpacity="0.16" />
          <stop offset="100%" stopColor="#101C30" stopOpacity="0" />
        </linearGradient>

        <clipPath id="arcticBallClip">
          <circle cx="300" cy="252" r="124" />
        </clipPath>
      </defs>

      <circle cx="300" cy="252" r="240" fill="url(#arcticAmbientAura)" />
      <circle cx="300" cy="252" r="174" stroke="#DCE8FC" strokeOpacity="0.16" strokeWidth="1" />
      <circle cx="300" cy="252" r="216" stroke="#3878F2" strokeOpacity="0.22" strokeWidth="1" strokeDasharray="3 9" />

      {/* Sweeping Delivery & Shot Trajectories */}
      <path
        d="M52 444 Q 186 350 300 252 T 498 86"
        stroke="#FF795C"
        strokeOpacity="0.68"
        strokeWidth="1.6"
      />
      <path
        d="M90 124 Q 190 176 300 252 T 470 426"
        stroke="#DCE8FC"
        strokeOpacity="0.3"
        strokeWidth="1.2"
        strokeDasharray="4 7"
      />

      {/* Architectural Stumps */}
      <g opacity="0.7">
        <rect x="256" y="340" width="8" height="190" rx="4" fill="url(#arcticStumpShade)" />
        <rect x="296" y="328" width="8" height="202" rx="4" fill="url(#arcticStumpShade)" />
        <rect x="336" y="340" width="8" height="190" rx="4" fill="url(#arcticStumpShade)" />
        <line x1="248" y1="336" x2="294" y2="328" stroke="#FF795C" strokeOpacity="0.65" strokeWidth="3.2" strokeLinecap="round" />
        <line x1="306" y1="328" x2="352" y2="336" stroke="#FF795C" strokeOpacity="0.65" strokeWidth="3.2" strokeLinecap="round" />
      </g>

      {/* Sculpted Cricket Ball */}
      <circle cx="300" cy="252" r="124" fill="url(#arcticBallSphere)" />
      <circle cx="300" cy="252" r="124" fill="url(#arcticBallRimCoral)" />

      {/* Stitched Coral & White Seam */}
      <g clipPath="url(#arcticBallClip)">
        <path
          d="M198 136 C 242 204, 344 294, 412 372"
          stroke="#0D1A2B"
          strokeOpacity="0.58"
          strokeWidth="18"
        />
        <path
          d="M194 132 C 238 200, 340 290, 408 368"
          stroke="#FF795C"
          strokeWidth="2.2"
          strokeDasharray="5 5"
          strokeLinecap="round"
        />
        <path
          d="M204 140 C 248 208, 350 298, 418 376"
          stroke="#FFFFFF"
          strokeOpacity="0.92"
          strokeWidth="2"
          strokeDasharray="5 5"
          strokeLinecap="round"
        />
        <path
          d="M199 136 C 243 204, 345 294, 413 372"
          stroke="#DCE8FC"
          strokeOpacity="0.32"
          strokeWidth="1.2"
        />
        <path
          d="M214 198 C 228 162, 266 140, 304 142"
          stroke="#FFFFFF"
          strokeOpacity="0.36"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
      </g>

      <circle
        cx="300"
        cy="252"
        r="124"
        stroke="#DCE8FC"
        strokeOpacity="0.28"
        strokeWidth="1.2"
      />

      <circle cx="498" cy="86" r="4.5" fill="#FF795C" />
      <circle cx="90" cy="124" r="3" fill="#DCE8FC" fillOpacity="0.85" />
    </svg>
  );
}
