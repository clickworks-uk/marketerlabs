import type { ReactNode } from "react";
import { Badge, type Tone } from "@/components/ui";

/**
 * How this installation is configured, in one line.
 *
 * These facts have to be visible — a user must never wonder whether an email
 * actually went out, or whether what they typed will still be there tomorrow.
 * But three stacked banners pushed the actual page below the fold on every
 * screen, which made the product worse at the thing it is for.
 *
 * So they collapse to a strip of pills that opens on click. The state is
 * still never more than a glance away, and it costs one line instead of
 * twelve.
 */
export interface EnvFact {
  label: string;
  tone: Tone;
  title: string;
  detail: ReactNode;
}

export function EnvStrip({ facts }: { facts: EnvFact[] }) {
  if (!facts.length) return null;

  return (
    <details className="group mb-3 rounded-card border border-line bg-raised">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-2.5 py-1.5 [&::-webkit-details-marker]:hidden">
        <svg
          viewBox="0 0 16 16"
          className="h-3 w-3 shrink-0 text-faint transition-transform group-open:rotate-90"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="M6 3.5 10.5 8 6 12.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="font-display text-[9.5px] uppercase tracking-[0.14em] text-faint">This installation</span>
        <span className="flex flex-wrap items-center gap-1.5">
          {facts.map((f) => (
            <Badge key={f.label} tone={f.tone} title={f.title}>
              {f.label}
            </Badge>
          ))}
        </span>
        <span className="ml-auto text-[11px] text-faint group-open:hidden">what these mean</span>
      </summary>
      <ul className="flex flex-col gap-2 border-t border-line px-3 py-2.5">
        {facts.map((f) => (
          <li key={f.label} className="flex gap-2.5">
            <span className="mt-[1px] shrink-0">
              <Badge tone={f.tone}>{f.label}</Badge>
            </span>
            <span className="min-w-0">
              <span className="font-display block text-[12.5px] tracking-[0.015em]">{f.title}</span>
              <span className="mt-0.5 block max-w-[86ch] text-[12px] leading-relaxed text-muted">{f.detail}</span>
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
