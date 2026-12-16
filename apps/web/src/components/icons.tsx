/** One stroke family (1.6px, round joins) for every icon. Drawn to match the mockups' red line icons. */
type P = { className?: string };
const base = { fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };

export const IconRocket = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...base}>
    <path d="M14.5 4.5c2.6-1.3 5-1.5 5-1.5s-.2 2.4-1.5 5l-5.6 5.6-3-3z" />
    <path d="M9.4 10.6 6 10l-2.5 2.5 4 1M13.4 14.6 14 18l-2.5 2.5-1-4" />
    <path d="M7.5 16.5 4 20" />
    <circle cx="15.5" cy="8.5" r="1.4" />
  </svg>
);
export const IconCoins = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...base}>
    <ellipse cx="15" cy="6" rx="5.5" ry="2.2" />
    <path d="M9.5 6v3c0 1.2 2.5 2.2 5.5 2.2s5.5-1 5.5-2.2V6M9.5 9v3c0 1.2 2.5 2.2 5.5 2.2s5.5-1 5.5-2.2V9" />
    <ellipse cx="8.5" cy="13" rx="5.5" ry="2.2" />
    <path d="M3 13v3c0 1.2 2.5 2.2 5.5 2.2S14 17.2 14 16v-3M3 16v2.5c0 1.2 2.5 2.2 5.5 2.2S14 19.7 14 18.5V16" />
  </svg>
);
export const IconWallet = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...base}>
    <path d="M4 7.5h14a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a1 1 0 0 1-1-1z" />
    <path d="M4 7.5 15 4l1 3.5" />
    <path d="M20 12h-4a1.5 1.5 0 0 0 0 3h4" />
  </svg>
);
export const IconLayers = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...base}>
    <path d="m12 3 9 5-9 5-9-5z" />
    <path d="m3 12 9 5 9-5M3 16l9 5 9-5" />
  </svg>
);
export const IconCycle = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...base}>
    <path d="M20 12a8 8 0 0 1-14 5.3M4 12A8 8 0 0 1 18 6.7" />
    <path d="M18 3v3.7h-3.7M6 21v-3.7h3.7" />
  </svg>
);
export const IconBars = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...base}>
    <path d="M5 20v-5M10 20v-8M15 20V9M20 20V4" strokeWidth={2.6} strokeLinecap="butt" />
  </svg>
);
export const IconPulse = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...base}>
    <path d="M2 12h5l2-4 3 9 3-13 2.5 8H22" />
  </svg>
);
export const IconCheck = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...base}>
    <circle cx="12" cy="12" r="9.2" />
    <path d="m8 12.2 2.8 2.8L16.5 9" />
  </svg>
);
export const IconArrowRight = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...base}>
    <path d="M4 12h15M14 6l6 6-6 6" />
  </svg>
);
export const IconSearch = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...base}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m16 16 4.5 4.5" />
  </svg>
);
export const IconCopy = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...base}>
    <rect x="8" y="8" width="12" height="12" rx="2" />
    <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
  </svg>
);
export const IconExternal = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...base}>
    <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
  </svg>
);
export const IconShield = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...base}>
    <path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6z" />
    <path d="m9 12 2 2 4-4" />
  </svg>
);
export const IconLink = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...base}>
    <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
    <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
  </svg>
);
