import React from 'react';

export const BrandBrainMark: React.FC<{ className?: string }> = ({ className = 'w-7 h-7' }) => (
  <svg
    viewBox="0 0 48 48"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    {/* Left hemisphere */}
    <path
      d="M23.2 9.2C19.6 9.2 16.9 11.2 15.8 14.1C13.2 14.5 11.2 16.6 11.2 19.3C9.4 20.6 8.5 23 9.2 25.4C8.4 27.9 9.5 30.8 11.8 32.1C12.3 35.1 14.9 37.6 18.2 38C19.8 39.2 22.1 39.2 23.2 37.8V9.2Z"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    {/* Right hemisphere */}
    <path
      d="M24.8 9.2C28.4 9.2 31.1 11.2 32.2 14.1C34.8 14.5 36.8 16.6 36.8 19.3C38.6 20.6 39.5 23 38.8 25.4C39.6 27.9 38.5 30.8 36.2 32.1C35.7 35.1 33.1 37.6 29.8 38C28.2 39.2 25.9 39.2 24.8 37.8V9.2Z"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    {/* Organic brain folds - Left */}
    <path
      d="M19.8 13.6C17.8 14.2 16.8 16.2 17.7 18.1M14.4 18.4C15.8 19.4 16 21.5 14.5 22.7M12.6 25.6C14.7 25.5 16.4 27 16.1 29.1M15.8 33.2C17.6 32.3 19.4 33.1 20 34.8M19.4 21.8C20.9 22.4 21.4 24.1 20.4 25.5"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
    {/* Organic brain folds - Right */}
    <path
      d="M28.2 13.6C30.2 14.2 31.2 16.2 30.3 18.1M33.6 18.4C32.2 19.4 32 21.5 33.5 22.7M35.4 25.6C33.3 25.5 31.6 27 31.9 29.1M32.2 33.2C30.4 32.3 28.6 33.1 28 34.8M28.6 21.8C27.1 22.4 26.6 24.1 27.6 25.5"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </svg>
);

export const ChannelBrainProfileMark: React.FC<{ className?: string }> = ({ className = 'w-14 h-14' }) => (
  <svg
    viewBox="0 0 80 80"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <defs>
      <radialGradient id="cpHeadAura" cx="50%" cy="46%" r="50%">
        <stop offset="0%" stopColor="rgba(255,255,255,0.22)" />
        <stop offset="70%" stopColor="rgba(255,255,255,0.04)" />
        <stop offset="100%" stopColor="rgba(0,0,0,0)" />
      </radialGradient>
    </defs>
    <circle cx="40" cy="40" r="38" fill="#050506" stroke="rgba(255,255,255,0.3)" strokeWidth="1.5" />
    <circle cx="40" cy="36" r="28" fill="url(#cpHeadAura)" />
    {/* Head & shoulder silhouette looking right */}
    <path
      d="M20 75C22 65 27 60 31 58L32 51C25 48 22 41 22 33C22 21 31 13 42 13C52 13 59 19 60 28L63 34C64 36 62.5 38 60.5 38.5L59.5 43C59 47 56.5 49.5 52.5 50L50 53L51 60C56 62.5 60 67 62 75"
      fill="#0B0B0D"
      stroke="rgba(255,255,255,0.55)"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    {/* Illuminated brain inside cranium */}
    <path
      d="M40.5 18.5C34.5 18.5 30 22.5 30 28C27.5 29.5 27 33.5 29.5 36C29 39.5 32 42.5 36.5 42.5C39 44.5 43.5 44.5 46 42.5C49.5 42 52.5 39 52 35.5C54 33 53.5 29 51 27.5C50.5 22 46 18.5 40.5 18.5Z"
      fill="rgba(255,255,255,0.14)"
      stroke="#FFFFFF"
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
    <path
      d="M40.5 19.5V43M35 23.5C33 25 33 27.5 35 29M33.5 33.5C35.5 33 37.5 34.5 37 37M46 23.5C48 25 48 27.5 46 29M47.5 33.5C45.5 33 43.5 34.5 44 37"
      stroke="#FFFFFF"
      strokeWidth="1.2"
      strokeLinecap="round"
    />
  </svg>
);

export const CreatorPortraitAvatar: React.FC<{ className?: string }> = ({ className = 'w-9 h-9' }) => (
  <svg
    viewBox="0 0 44 44"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <circle cx="22" cy="22" r="21" fill="#18181B" stroke="rgba(255,255,255,0.35)" strokeWidth="1.4" />
    <path
      d="M9 40.5C11.5 33.5 16 30.5 22 30.5C28 30.5 32.5 33.5 35 40.5"
      fill="#2C2C32"
      stroke="rgba(255,255,255,0.45)"
      strokeWidth="1.2"
      strokeLinecap="round"
    />
    <circle cx="22" cy="18.5" r="7.2" fill="#2C2C32" stroke="rgba(255,255,255,0.65)" strokeWidth="1.3" />
    <path
      d="M15.4 17C15.5 12.2 18.6 9.8 22.8 10.2C26.7 10.6 29.2 13 29 17.2C27.5 15 25.2 14.2 22 14.2C18.8 14.2 16.8 15.2 15.4 17Z"
      fill="#0D0D0F"
    />
  </svg>
);

export const AssistantBotEmblem: React.FC<{ className?: string }> = ({ className = 'w-10 h-10' }) => (
  <svg
    viewBox="0 0 44 44"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <line x1="22" y1="5" x2="22" y2="10" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" />
    <circle cx="22" cy="4.5" r="2.2" fill="#FFFFFF" />
    <rect x="6" y="14" width="3" height="10" rx="1.5" fill="#D4D4D8" />
    <rect x="35" y="14" width="3" height="10" rx="1.5" fill="#D4D4D8" />
    <rect x="9.5" y="10" width="25" height="20" rx="7" fill="#FFFFFF" />
    <rect x="13" y="14" width="18" height="10" rx="4" fill="#0B0B0D" />
    <circle cx="18" cy="19" r="2" fill="#FFFFFF" />
    <circle cx="26" cy="19" r="2" fill="#FFFFFF" />
    <path d="M19 26.8C20.8 28 23.2 28 25 26.8" stroke="#0B0B0D" strokeWidth="1.6" strokeLinecap="round" />
    <path d="M13 33.5C15 31 29 31 31 33.5L32.5 39H11.5L13 33.5Z" fill="#E4E4E7" />
  </svg>
);

export const MonochromeHeroArt: React.FC<{ className?: string }> = ({ className = '' }) => (
  <svg
    viewBox="0 0 560 320"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
    preserveAspectRatio="xMaxYMax slice"
  >
    <defs>
      <radialGradient id="brainAura" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(465 138) rotate(90) scale(130 130)">
        <stop offset="0%" stopColor="rgba(255,255,255,0.22)" />
        <stop offset="50%" stopColor="rgba(255,255,255,0.06)" />
        <stop offset="100%" stopColor="rgba(255,255,255,0)" />
      </radialGradient>
      <radialGradient id="figureRimGlow" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(310 175) rotate(90) scale(150 150)">
        <stop offset="0%" stopColor="rgba(255,255,255,0.16)" />
        <stop offset="65%" stopColor="rgba(255,255,255,0.03)" />
        <stop offset="100%" stopColor="rgba(255,255,255,0)" />
      </radialGradient>
      <linearGradient id="beamGrad" x1="165" y1="315" x2="365" y2="10" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="rgba(255,255,255,0)" />
        <stop offset="50%" stopColor="rgba(255,255,255,0.06)" />
        <stop offset="100%" stopColor="rgba(255,255,255,0)" />
      </linearGradient>
      <linearGradient id="jacketShade" x1="210" y1="185" x2="355" y2="320" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#3B3B40" />
        <stop offset="48%" stopColor="#1B1B1E" />
        <stop offset="100%" stopColor="#09090B" />
      </linearGradient>
      <linearGradient id="skinShade" x1="255" y1="100" x2="310" y2="185" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#45454B" />
        <stop offset="70%" stopColor="#1E1E22" />
        <stop offset="100%" stopColor="#0F0F12" />
      </linearGradient>
      <linearGradient id="hairShade" x1="255" y1="55" x2="345" y2="145" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#17171A" />
        <stop offset="60%" stopColor="#0B0B0D" />
        <stop offset="100%" stopColor="#060607" />
      </linearGradient>
    </defs>

    {/* Soft atmospheric glows and diagonal light ray */}
    <circle cx="465" cy="138" r="130" fill="url(#brainAura)" />
    <circle cx="310" cy="175" r="145" fill="url(#figureRimGlow)" />
    <polygon points="145,320 275,0 440,0 245,320" fill="url(#beamGrad)" />

    {/* Orbital geometry */}
    <ellipse
      cx="378"
      cy="146"
      rx="165"
      ry="96"
      transform="rotate(-14 378 146)"
      stroke="rgba(255,255,255,0.16)"
      strokeWidth="1"
    />
    <ellipse
      cx="392"
      cy="154"
      rx="132"
      ry="148"
      transform="rotate(26 392 154)"
      stroke="rgba(255,255,255,0.11)"
      strokeWidth="1"
    />
    <ellipse
      cx="362"
      cy="168"
      rx="192"
      ry="70"
      transform="rotate(9 362 168)"
      stroke="rgba(255,255,255,0.07)"
      strokeWidth="1"
      strokeDasharray="3 6"
    />

    {/* Crisp stars & atmospheric particles */}
    <circle cx="152" cy="108" r="1.5" fill="rgba(255,255,255,0.45)" />
    <circle cx="206" cy="54" r="1.2" fill="rgba(255,255,255,0.5)" />
    <circle cx="395" cy="48" r="1.6" fill="rgba(255,255,255,0.55)" />
    <circle cx="526" cy="72" r="1.4" fill="rgba(255,255,255,0.4)" />
    <circle cx="416" cy="248" r="1.8" fill="rgba(255,255,255,0.5)" />
    <path
      d="M212 198L214.4 205.6L222 208L214.4 210.4L212 218L209.6 210.4L202 208L209.6 205.6L212 198Z"
      fill="rgba(255,255,255,0.9)"
    />
    <path
      d="M526 238L528.8 246.2L537 249L528.8 251.8L526 260L523.2 251.8L515 249L523.2 246.2L526 238Z"
      fill="rgba(255,255,255,0.85)"
    />
    <path
      d="M174 128L175.6 132.4L180 134L175.6 135.6L174 140L172.4 135.6L168 134L172.4 132.4L174 128Z"
      fill="rgba(255,255,255,0.65)"
    />

    {/* Floating translucent neural brain on the right */}
    <g stroke="rgba(255,255,255,0.62)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path
        d="M466 70C445 70 429 82 424 100C409 103 398 117 399 133C390 142 387 157 394 169C392 183 401 198 417 202C426 215 445 220 462 213C466 211 468 207 468 203V74C468 72 467 70 466 70Z"
        fill="rgba(255,255,255,0.03)"
      />
      <path
        d="M475 70C496 70 512 82 517 100C532 103 543 117 542 133C551 142 554 157 547 169C549 183 540 198 524 202C515 215 496 220 479 213C475 211 473 207 473 203V74C473 72 474 70 475 70Z"
        fill="rgba(255,255,255,0.03)"
      />
      {/* Sulci details */}
      <path d="M446 92C434 96 428 109 435 120M418 122C429 127 432 141 422 150M411 168C425 166 435 175 433 189M437 195C448 190 458 194 461 203M443 136C453 140 456 151 449 160" stroke="rgba(255,255,255,0.45)" strokeWidth="1.2" />
      <path d="M495 92C507 96 513 109 506 120M523 122C512 127 509 141 519 150M530 168C516 166 506 175 508 189M504 195C493 190 483 194 480 203M498 136C488 140 485 151 492 160" stroke="rgba(255,255,255,0.45)" strokeWidth="1.2" />
    </g>

    {/* Stylized monochrome creator seen from 3/4 back profile looking toward brain */}
    <g>
      {/* Torso / Collared shirt & jacket */}
      <path
        d="M168 320L198 242C206 221 224 207 248 200L280 191L332 195C356 198 377 214 388 238L418 320H168Z"
        fill="url(#jacketShade)"
      />
      {/* Jacket fold shadows */}
      <path
        d="M236 224C250 250 258 282 262 320M314 218C324 252 332 284 338 320M220 264L255 248M324 242L362 272"
        stroke="rgba(255,255,255,0.16)"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      {/* Strong rim highlight on right shoulder and back sleeve */}
      <path
        d="M332 195C356 198 377 214 388 238L416 318"
        stroke="rgba(255,255,255,0.94)"
        strokeWidth="2.8"
        strokeLinecap="round"
      />
      <path
        d="M170 318L198 242C206 222 222 208 244 201"
        stroke="rgba(255,255,255,0.35)"
        strokeWidth="1.4"
        strokeLinecap="round"
      />

      {/* Crisp Shirt Collar */}
      <path
        d="M256 198L285 218L334 196L318 178L270 176L256 198Z"
        fill="#242429"
        stroke="rgba(255,255,255,0.68)"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M318 178L334 196"
        stroke="rgba(255,255,255,0.95)"
        strokeWidth="2.2"
        strokeLinecap="round"
      />

      {/* Neck & Back Jawline Profile (facing right-away) */}
      <path
        d="M276 148L271 182C284 190 302 190 314 180L314 152Z"
        fill="url(#skinShade)"
        stroke="rgba(255,255,255,0.45)"
        strokeWidth="1.3"
      />
      {/* Jaw + Cheek + Ear looking right */}
      <path
        d="M266 112C264 134 274 156 294 162C312 167 328 158 336 142C342 130 344 114 340 100"
        fill="url(#skinShade)"
        stroke="rgba(255,255,255,0.68)"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      {/* Left Ear detail */}
      <path
        d="M277 125C270 123 266 130 269 138C272 144 279 145 282 140"
        fill="#1E1E22"
        stroke="rgba(255,255,255,0.6)"
        strokeWidth="1.3"
        strokeLinecap="round"
      />

      {/* Tousled anime-inspired hair silhouette with crisp white rim highlight */}
      <path
        d="M274 134C268 128 258 128 254 118C246 114 244 102 252 94C247 84 256 71 268 72C272 60 288 55 298 63C310 55 328 60 334 73C346 74 353 86 347 97C353 105 349 116 341 120C337 104 326 95 312 94C298 93 288 103 284 119C280 121 276 127 274 134Z"
        fill="url(#hairShade)"
        stroke="rgba(255,255,255,0.85)"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {/* Extra white rim glow on right hair crown */}
      <path
        d="M298 63C310 55 328 60 334 73C346 74 353 86 347 97C353 105 349 116 341 120"
        stroke="rgba(255,255,255,0.96)"
        strokeWidth="2.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </g>
  </svg>
);
