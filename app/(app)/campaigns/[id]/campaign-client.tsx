"use client";

import { useActionState } from "react";
import { generateSequenceAction, launchCampaignAction, type ActionState } from "@/app/actions";
import { Badge, Card, CardHeader, Field, Notice, buttonClass, inputClass, selectClass } from "@/components/ui";
import { WRITING_STYLES, STYLE_GUIDANCE } from "@/lib/ai/outreach";

export function SequenceGenerator({
  campaignId,
  services,
  companies,
}: {
  campaignId: string;
  services: { id: string; name: string; priceIsQuotable: boolean }[];
  companies: { id: string; name: string; observations: number }[];
}) {
  const [state, run, pending] = useActionState<ActionState, FormData>(generateSequenceAction, {});
  const guardrails = state.data as { check: string; passed: boolean; detail: string }[] | undefined;

  return (
    <Card>
      <CardHeader
        title="Generate the sequence"
        description="Copy is written only from your brand profile, your services and evidenced research findings. Hypotheses are never passed to the writer."
      />
      <form action={run} className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="campaignId" value={campaignId} />
        <Field label="Emails in the sequence" htmlFor="steps">
          <input id="steps" name="steps" type="number" min={1} max={6} defaultValue={3} className={`${inputClass} w-24`} />
        </Field>
        <Field label="Writing style" htmlFor="style">
          <select id="style" name="style" className={selectClass} defaultValue="consultative">
            {WRITING_STYLES.map((style) => (
              <option key={style} value={style}>
                {style.charAt(0).toUpperCase() + style.slice(1)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Lead with" htmlFor="serviceId">
          <select id="serviceId" name="serviceId" className={selectClass} defaultValue="">
            <option value="">Best match</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.priceIsQuotable ? " (price quotable)" : ""}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Write against" htmlFor="sampleCompanyId" hint="A researched company grounds the copy in real observations.">
          <select id="sampleCompanyId" name="sampleCompanyId" className={selectClass} defaultValue="">
            <option value="">Best-scored prospect</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.observations} observations)
              </option>
            ))}
          </select>
        </Field>
        <label className="flex items-center gap-2 pb-1.5 text-[12.5px]">
          <input type="checkbox" name="abTest" className="accent-[var(--accent)]" defaultChecked />
          Two variants per step (A/B)
        </label>
        <button type="submit" disabled={pending} className={buttonClass("primary")}>
          {pending ? "Writing…" : "Generate"}
        </button>
      </form>

      <p className="mt-2 text-[11.5px] leading-snug text-faint">
        {STYLE_GUIDANCE.consultative}
      </p>

      {state.message ? (
        <div className="mt-3">
          <Notice tone={state.message.includes("flagged") ? "caution" : "positive"} title="Sequence written">
            {state.message}
          </Notice>
        </div>
      ) : null}
      {state.error ? (
        <div className="mt-3">
          <Notice tone="critical" title="Could not generate">{state.error}</Notice>
        </div>
      ) : null}

      {guardrails ? (
        <div className="mt-3">
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">
            Guardrail checks on the generated copy
          </p>
          <ul className="flex flex-wrap gap-1.5">
            {guardrails.map((g) => (
              <li key={g.check}>
                <Badge tone={g.passed ? "positive" : "critical"} title={g.detail}>
                  {g.passed ? "✓" : "✗"} {g.check}
                </Badge>
              </li>
            ))}
          </ul>
          {guardrails.some((g) => !g.passed) ? (
            <ul className="mt-2 flex flex-col gap-1">
              {guardrails
                .filter((g) => !g.passed)
                .map((g) => (
                  <li key={g.check} className="text-[12px] leading-snug text-critical">
                    <strong>{g.check}:</strong> {g.detail}
                  </li>
                ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

export function LaunchControl({ campaignId, canLaunch }: { campaignId: string; canLaunch: boolean }) {
  const [state, launch, pending] = useActionState<ActionState, FormData>(launchCampaignAction, {});

  return (
    <div className="flex flex-col gap-2">
      <form action={launch}>
        <input type="hidden" name="campaignId" value={campaignId} />
        <button type="submit" disabled={pending || !canLaunch} className={buttonClass("primary")}>
          {pending ? "Checking…" : "Run compliance checks and launch"}
        </button>
      </form>
      {state.error ? <Notice tone="critical" title="Not launched">{state.error}</Notice> : null}
      {state.message ? <Notice tone="positive" title="Launched">{state.message}</Notice> : null}
    </div>
  );
}
