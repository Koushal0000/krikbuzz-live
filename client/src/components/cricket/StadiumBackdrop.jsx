/**
 * Original broadcast cricket stadium backdrop in Midnight Navy & Atlantic Blue
 * with crisp natural floodlight beams and delicate Sunset Coral rim accents.
 */
export function StadiumBackdrop({ className = '' }) {
  return (
    <svg
      viewBox="0 0 1440 460"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
      aria-hidden="true"
      className={`pointer-events-none select-none ${className}`}
    >
      <defs>
        <linearGradient id="arcticSkyBase" x1="720" y1="0" x2="720" y2="460" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#101C30" />
          <stop offset="52%" stopColor="#1B3457" />
          <stop offset="100%" stopColor="#142943" />
        </linearGradient>

        <radialGradient id="arcticCenterGlow" cx="50%" cy="44%" r="58%">
          <stop offset="0%" stopColor="#3878F2" stopOpacity="0.34" />
          <stop offset="52%" stopColor="#203B60" stopOpacity="0.16" />
          <stop offset="100%" stopColor="#101C30" stopOpacity="0" />
        </radialGradient>

        <linearGradient id="arcticBeamLeft" x1="185" y1="48" x2="720" y2="400" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#DCE8FC" stopOpacity="0.34" />
          <stop offset="38%" stopColor="#3878F2" stopOpacity="0.14" />
          <stop offset="100%" stopColor="#203B60" stopOpacity="0" />
        </linearGradient>

        <linearGradient id="arcticBeamRight" x1="1255" y1="48" x2="720" y2="400" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#DCE8FC" stopOpacity="0.34" />
          <stop offset="38%" stopColor="#3878F2" stopOpacity="0.14" />
          <stop offset="100%" stopColor="#203B60" stopOpacity="0" />
        </linearGradient>

        <radialGradient id="arcticLampFlare" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.9" />
          <stop offset="30%" stopColor="#DCE8FC" stopOpacity="0.42" />
          <stop offset="100%" stopColor="#3878F2" stopOpacity="0" />
        </radialGradient>

        <linearGradient id="arcticPitchFade" x1="720" y1="270" x2="720" y2="460" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#DCE8FC" stopOpacity="0.22" />
          <stop offset="55%" stopColor="#3878F2" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#142943" stopOpacity="0" />
        </linearGradient>
      </defs>

      <rect width="1440" height="460" fill="url(#arcticSkyBase)" />
      <rect width="1440" height="460" fill="url(#arcticCenterGlow)" />

      {/* Natural Stadium Floodlight Cones */}
      <polygon points="155,44 218,32 880,430 520,430" fill="url(#arcticBeamLeft)" />
      <polygon points="1285,44 1222,32 560,430 920,430" fill="url(#arcticBeamRight)" />

      {/* Sweeping Amphitheater Canopy Tiers */}
      <path
        d="M-60 220 Q 720 46 1500 220 L1500 296 Q 720 132 -60 296 Z"
        fill="#13253E"
        fillOpacity="0.62"
      />
      <path
        d="M-60 220 Q 720 46 1500 220"
        stroke="#DCE8FC"
        strokeOpacity="0.26"
        strokeWidth="1.25"
      />
      <path
        d="M-60 264 Q 720 112 1500 264"
        stroke="#3878F2"
        strokeOpacity="0.22"
        strokeWidth="1"
      />
      <path
        d="M-40 310 Q 720 176 1480 310"
        stroke="#FF795C"
        strokeOpacity="0.2"
        strokeWidth="1"
      />

      {/* Canopy Structural Ribs */}
      <g stroke="#DCE8FC" strokeOpacity="0.09" strokeWidth="1">
        <line x1="220" y1="164" x2="180" y2="286" />
        <line x1="360" y1="140" x2="340" y2="268" />
        <line x1="510" y1="124" x2="500" y2="256" />
        <line x1="720" y1="116" x2="720" y2="248" />
        <line x1="930" y1="124" x2="940" y2="256" />
        <line x1="1080" y1="140" x2="1100" y2="268" />
        <line x1="1220" y1="164" x2="1260" y2="286" />
      </g>

      {/* Distant Stadium Crowd Ambient Lights */}
      <path
        d="M70 294 Q 720 190 1370 294"
        stroke="#DCE8FC"
        strokeOpacity="0.22"
        strokeWidth="2"
        strokeDasharray="2 12"
      />
      <path
        d="M120 316 Q 720 222 1320 316"
        stroke="#FF795C"
        strokeOpacity="0.18"
        strokeWidth="1.4"
        strokeDasharray="1 11"
      />

      {/* Ground Oval & 30-Yard Circle */}
      <ellipse
        cx="720"
        cy="428"
        rx="680"
        ry="140"
        fill="#101C30"
        fillOpacity="0.58"
        stroke="#DCE8FC"
        strokeOpacity="0.2"
        strokeWidth="1.2"
      />
      <ellipse
        cx="720"
        cy="428"
        rx="410"
        ry="84"
        stroke="#3878F2"
        strokeOpacity="0.24"
        strokeWidth="1"
        strokeDasharray="5 8"
      />

      {/* Perspective Pitch Strip */}
      <polygon
        points="688,298 752,298 814,460 626,460"
        fill="url(#arcticPitchFade)"
        stroke="#DCE8FC"
        strokeOpacity="0.2"
        strokeWidth="1"
      />
      <line x1="674" y1="326" x2="766" y2="326" stroke="#FFFFFF" strokeOpacity="0.24" strokeWidth="1" />
      <line x1="650" y1="406" x2="790" y2="406" stroke="#FFFFFF" strokeOpacity="0.24" strokeWidth="1" />

      {/* Left Floodlight Tower */}
      <g opacity="0.95">
        <rect x="172" y="42" width="58" height="18" rx="4" fill="#101C30" stroke="#DCE8FC" strokeOpacity="0.4" strokeWidth="1" />
        <circle cx="201" cy="51" r="76" fill="url(#arcticLampFlare)" />
        <circle cx="186" cy="51" r="2.8" fill="#FFFFFF" />
        <circle cx="201" cy="51" r="3.2" fill="#FFFFFF" />
        <circle cx="216" cy="51" r="2.8" fill="#FFFFFF" />
      </g>

      {/* Right Floodlight Tower */}
      <g opacity="0.95">
        <rect x="1210" y="42" width="58" height="18" rx="4" fill="#101C30" stroke="#DCE8FC" strokeOpacity="0.4" strokeWidth="1" />
        <circle cx="1239" cy="51" r="76" fill="url(#arcticLampFlare)" />
        <circle cx="1224" cy="51" r="2.8" fill="#FFFFFF" />
        <circle cx="1239" cy="51" r="3.2" fill="#FFFFFF" />
        <circle cx="1254" cy="51" r="2.8" fill="#FFFFFF" />
      </g>
    </svg>
  );
}
