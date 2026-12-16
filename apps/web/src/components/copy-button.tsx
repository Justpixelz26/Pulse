"use client";
import { useState } from "react";
import { IconCheck, IconCopy } from "./icons";

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setState("copied");
        } catch {
          setState("failed");
        }
        setTimeout(() => setState("idle"), 1600);
      }}
      className="relative z-10 inline-flex h-11 w-11 items-center sm:h-9 sm:w-9 justify-center rounded-[6px] text-muted transition-colors hover:bg-raised hover:text-fg"
      aria-label={label}
    >
      {state === "copied" ? <IconCheck className="h-4 w-4 text-up" /> : <IconCopy className="h-4 w-4" />}
      <span role="status" className="sr-only">{state === "copied" ? "Copied" : state === "failed" ? "Couldn't copy" : ""}</span>
    </button>
  );
}
