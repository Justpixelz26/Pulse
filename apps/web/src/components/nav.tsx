"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Wordmark } from "./logo";
import { ArrowUpRight } from "./arrows";

const LINKS = [
  { href: "/how-it-works", label: "How It Works" },
  { href: "/engine", label: "Engine" },
  { href: "/terminal", label: "Terminal" },
  { href: "/explore", label: "Explore" },
];

export function Nav() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && open) {
        setOpen(false);
        toggle.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const isActive = (href: string) => path === href || path.startsWith(href + "/") || (href === "/explore" && path.startsWith("/token/"));

  return (
    <header className="sticky top-0 z-40 border-b border-transparent bg-[rgb(250_246_242/0.82)] backdrop-blur-md supports-[backdrop-filter]:bg-[rgb(250_246_242/0.72)]">
      <div className="wrap flex h-[76px] items-center justify-between gap-4 lg:gap-6">
        <Link href="/" prefetch={false} aria-label="Pulse home" className="-m-2 shrink-0 p-2">
          <Wordmark />
        </Link>
        <nav aria-label="Primary" className="hidden flex-1 items-center justify-between md:flex">
          <div className="seg mx-auto [&>*]:!px-3 lg:[&>*]:!px-4">
            {LINKS.map((l) => (
              <Link key={l.href} href={l.href} aria-current={isActive(l.href) ? "page" : undefined} className="inline-flex items-center">
                {l.label}
              </Link>
            ))}
          </div>
          <Link href="/launch" prefetch={false} className="btn btn-primary btn-sm" aria-current={path === "/launch" ? "page" : undefined}>
            Launch Token <ArrowUpRight />
          </Link>
        </nav>
        <button
          ref={toggle}
          type="button"
          className="btn btn-quiet min-h-[44px] px-3 md:hidden"
          aria-expanded={open}
          aria-controls="mobile-menu"
          onClick={() => setOpen((v) => !v)}
        >
          <span className="sr-only">{open ? "Close menu" : "Open menu"}</span>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden>
            {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
          </svg>
        </button>
      </div>
      {open && (
        <div id="mobile-menu" className="absolute inset-x-0 top-full z-40 h-[100dvh] border-t border-line bg-ink md:hidden">
          <nav aria-label="Mobile" className="wrap flex flex-col gap-1 pt-4">
            {[...LINKS, { href: "/docs", label: "Docs" }].map((l) => (
              <Link
                key={l.href}
                href={l.href}
                aria-current={isActive(l.href) ? "page" : undefined}
                className={`flex min-h-[58px] items-center border-b border-line-soft font-display text-[22px] font-bold tracking-[-0.02em] ${isActive(l.href) ? "text-pulse-ink" : "text-fg"}`}
              >
                {l.label}
              </Link>
            ))}
            <Link href="/launch" prefetch={false} className="btn btn-primary mt-6 w-full">
              Launch Token <ArrowUpRight />
            </Link>
          </nav>
        </div>
      )}
    </header>
  );
}
