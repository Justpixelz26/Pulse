"use client";
import { useEffect } from "react";
import { usePathname } from "next/navigation";

const SEL = ".breathe, .squish, .float-slow, .coin-run, .cycle-hl";

/** Pauses every idle loop that is off screen, so nothing animates where nobody can see it. */
export function MotionPause() {
  const path = usePathname();
  useEffect(() => {
    if (!("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) (e.target as HTMLElement).classList.toggle("motion-off", !e.isIntersecting);
    });
    const t = setTimeout(() => document.querySelectorAll(SEL).forEach((el) => io.observe(el)), 50);
    return () => { clearTimeout(t); io.disconnect(); };
  }, [path]);
  return null;
}
