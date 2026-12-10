"use client";

import { useActionState } from "react";
import { reviewCopyAction, type ActionState } from "@/app/actions";
import { Badge, Card, CardHeader, Field, Meter, Notice, Stripe, buttonClass, inputClass } from "@/components/ui";

interface ReviewRow {
  voiceScore: number | null;
  engine: "ai" | "deterministic";
  findings: {
    kind: string;
    severity: "info" | "warning" | "critical";
    title: string;
    detail: string;
    excerpt?: string;
    suggestion?: string;
  }[];
}

const SAMPLE = `Hi Sam,

We're an award-winning agency and we've helped over 200 businesses double their enquiries. We guarantee first page of Google within 90 days.

As we discussed, I'd love to leverage our best-in-class solution to supercharge your digital presence and move the needle on your KPIs.

Worth a quick sync?`;

export function CopyReview({ usableClaims, hasVoice }: { usableClaims: number; hasVoice: boolean }) {
  const [state, run, pending] = useActionState<ActionState, FormData>(reviewCopyAction, {});
  const result = state.data as ReviewRow | undefined;

  const critical = result?.findings.filter((f) => f.severity === "critical") ?? [];
  const warnings = result?.findings.filter((f) => f.severity === "warning") ?? [];
  const info = result?.findings.filter((f) => f.severity === "info") ?? [];

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader
          title="Check a piece of copy"
          description={`Checked against ${usableClaims} substantiated claim${usableClaims === 1 ? "" : "s"}, your prohibited wording${hasVoice ? ", and how you actually write" : " — add writing samples under Voice to compare tone as well"}.`}
        />
        <form action={run} className="flex flex-col gap-3">
          <Field label="What is this?" htmlFor="label">
            <input id="label" name="label" className={inputClass} placeholder="Homepage hero, January" />
          </Field>
          <Field label="The copy" htmlFor="content">
            <textarea
              id="content"
              name="content"
              rows={10}
              required
              defaultValue={SAMPLE}
              className={`${inputClass} resize-y font-mono text-[12px] leading-relaxed`}
            />
          </Field>
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={pending} className={buttonClass("primary")}>
              {pending ? "Checking…" : "Check against the brand"}
            </button>
            {state.message ? <span className="text-[12px] text-muted">{state.message}</span> : null}
          </div>
        </form>
        {state.error ? (
          <div className="mt-3">
            <Notice tone="critical" title="Could not check">{state.error}</Notice>
          </div>
        ) : null}
      </Card>

      {result ? (
        <Card>
          <CardHeader
            title="Result"
            description={
              critical.length
                ? `${critical.length} thing${critical.length === 1 ? "" : "s"} here should not be published as written.`
                : "Nothing in this copy makes a claim you cannot back up."
            }
            action={
              <Badge tone={result.engine === "ai" ? "info" : "neutral"}>
                {result.engine === "ai" ? "AI" : "Rules"}
              </Badge>
            }
          />

          {result.voiceScore !== null ? (
            <div className="mb-4 max-w-[320px]">
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-faint">
                How closely it reads like you
              </p>
              <Meter value={result.voiceScore} label="voice match" />
            </div>
          ) : null}

          {[
            { label: "Must fix", items: critical, tone: "critical" as const },
            { label: "Worth changing", items: warnings, tone: "caution" as const },
            { label: "Notes", items: info, tone: "info" as const },
          ]
            .filter((group) => group.items.length)
            .map((group) => (
              <div key={group.label} className="mb-4 last:mb-0">
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">{group.label}</p>
                <ul className="flex flex-col gap-2">
                  {group.items.map((finding, index) => (
                    <li
                      key={`${finding.title}-${index}`}
                      className="relative overflow-hidden rounded-card border border-line bg-sunken py-2.5 pl-4 pr-3"
                    >
                      <Stripe tone={finding.kind === "good" ? "positive" : group.tone} />
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="text-[12.5px] font-semibold">{finding.title}</p>
                        <Badge tone={finding.kind === "good" ? "positive" : group.tone}>
                          {finding.kind.replace(/_/g, " ")}
                        </Badge>
                      </div>
                      <p className="mt-0.5 text-[12px] leading-snug text-muted">{finding.detail}</p>
                      {finding.excerpt ? (
                        <p className="mt-1 border-l-2 border-line-strong pl-2 font-mono text-[11px] leading-snug text-faint">
                          {finding.excerpt}
                        </p>
                      ) : null}
                      {finding.suggestion ? (
                        <p className="mt-1 text-[11.5px] leading-snug">
                          <strong>Instead:</strong> {finding.suggestion}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
        </Card>
      ) : null}
    </div>
  );
}
