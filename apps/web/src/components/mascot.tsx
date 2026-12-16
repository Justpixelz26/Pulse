/* The Pulse mascots: cream hearts with coral coins. Recolored from the supplied artwork (scripts/mascot-recolor.py). */
const SRC = {
  coin: { src: "/mascots/heart-coin.webp", w: 900, h: 871, alt: "Pulse mascot, a cream heart holding a coral Pulse coin" },
  collect: { src: "/mascots/heart-collect.webp", w: 560, h: 592, alt: "Pulse mascot gathering coral coins" },
  treasury: { src: "/mascots/heart-treasury.webp", w: 560, h: 478, alt: "Pulse mascot beside a treasury safe and a stack of coins" },
  deploy: { src: "/mascots/heart-deploy.webp", w: 560, h: 499, alt: "Pulse mascot inside a loop of coins moving out and back" },
  stack: { src: "/mascots/coin-stack.webp", w: 260, h: 231, alt: "" },
  single: { src: "/mascots/coin.webp", w: 64, h: 68, alt: "" },
  coinSm: { src: "/mascots/heart-coin-sm.webp", w: 420, h: 406, alt: "Pulse mascot, a cream heart holding a coral Pulse coin" },
} as const;
export type MascotName = keyof typeof SRC;

export function Mascot({
  name,
  className = "",
  alt,
  priority = false,
  motion = "breathe",
  sizes,
  imgClassName = "block h-auto w-full",
  delay = 0,
}: {
  name: MascotName;
  className?: string;
  alt?: string;
  priority?: boolean;
  motion?: "breathe" | "float" | "none";
  sizes?: string;
  imgClassName?: string;
  /** Seconds to offset the idle motion, so neighbouring mascots don't move in lockstep. */
  delay?: number;
}) {
  const m = SRC[name];
  const img = (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={m.src}
      width={m.w}
      height={m.h}
      alt={alt ?? m.alt}
      sizes={sizes}
      decoding="async"
      loading={priority ? "eager" : "lazy"}
      draggable={false}
      className={`select-none ${imgClassName}`}
    />
  );
  if (motion === "none") return <div className={className}>{img}</div>;
  if (motion === "float") return <div className={`float-slow ${className}`}>{img}</div>;
  return (
    <div className={className}>
      <div className="breathe h-full" style={delay ? { animationDelay: `-${delay}s` } : undefined}>
        <div className="squish h-full" style={delay ? { animationDelay: `-${delay * 2.3}s` } : undefined}>{img}</div>
      </div>
    </div>
  );
}
