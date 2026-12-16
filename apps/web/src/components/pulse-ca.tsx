import { PULSE_MINT } from "@/lib/pulse-token";
import { CopyButton } from "./copy-button";

/** $PULSE contract address with a copy button. */
export function PulseCA({ className = "" }: { className?: string }) {
  if (!PULSE_MINT) return null;
  return (
    <div className={`inline-flex max-w-full items-center gap-2 rounded-full border border-line bg-surface py-1 pl-4 pr-1 ${className}`}>
      <span className="shrink-0 text-[13px] font-bold text-pulse-ink">$PULSE CA</span>
      <span className="tnum min-w-0 truncate text-[13px] text-muted sm:text-[14px]" title={PULSE_MINT}>{PULSE_MINT}</span>
      <CopyButton value={PULSE_MINT} label="Copy $PULSE contract address" />
    </div>
  );
}
