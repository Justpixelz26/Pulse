/**
 * The supplied Pulse mark, vectorised 1:1 from the approved logo file
 * (public/pulse-logo-source.png, 1254×1254). Vertices were measured from the
 * artwork's pixels; the arms keep their tapered-wedge shape.
 */
export const MARK_VIEWBOX = "100 360 1060 470";
// Centre-line of the zig-zag, in source-image coordinates.
export const MARK_POINTS = "444,642 493,548 559,712 668,376 716,815 810,578 846,642";
const LEFT_ARM = "108,641 444,631 450,653 108,642";
const RIGHT_ARM = "840,631 1146,640 1146,641 840,653";

export function PulseMark({ className, title = "Pulse" }: { className?: string; title?: string }) {
  return (
    <svg viewBox={MARK_VIEWBOX} className={className} fill="none" {...(title ? { role: "img", "aria-label": title } : { "aria-hidden": true })}>
      <polygon points={LEFT_ARM} fill="var(--color-pulse)" />
      <polygon points={RIGHT_ARM} fill="var(--color-pulse)" />
      <polyline points={MARK_POINTS} stroke="var(--color-pulse)" strokeWidth={22} strokeLinejoin="miter" strokeMiterlimit={8} strokeLinecap="butt" />
    </svg>
  );
}

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/mascots/heart-logo.webp" alt="" width={60} height={56} className="h-[38px] w-auto" decoding="async" />
      <span className="wordmark text-[19px] text-fg">PULSE</span>
    </span>
  );
}
