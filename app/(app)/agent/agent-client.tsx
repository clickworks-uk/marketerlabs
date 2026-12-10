"use client";

import { useActionState } from "react";
import { runAgentAction, type ActionState } from "@/app/actions";
import { Card, CardHeader, Field, Notice, buttonClass, inputClass } from "@/components/ui";
import { formatDateTime } from "@/lib/format";

export function RunAgent() {
  const [state, run, pending] = useActionState<ActionState, FormData>(runAgentAction, {});
  const transcript = state.data as { step: string; detail: string; at: string }[] | undefined;

  return (
    <Card>
      <CardHeader
        title="Run the agent"
        description="It researches, scores and prepares. It does not send, quote, discount or agree terms — those come back to you as proposals."
      />
      <form action={run} className="flex flex-wrap items-end gap-3">
        <div className="min-w-[260px] flex-1">
          <Field label="What should it work on?" htmlFor="goal">
            <input
              id="goal"
              name="goal"
              defaultValue="Find and qualify the best prospects, and work the inbox."
              className={inputClass}
            />
          </Field>
        </div>
        <Field label="Prospects to touch" htmlFor="maxProspects">
          <input id="maxProspects" name="maxProspects" type="number" min={1} max={25} defaultValue={5} className={`${inputClass} w-24`} />
        </Field>
        <button type="submit" disabled={pending} className={buttonClass("primary")}>
          {pending ? "Working…" : "Run"}
        </button>
      </form>

      {state.message ? (
        <div className="mt-3">
          <Notice tone="positive" title="Run finished">{state.message}</Notice>
        </div>
      ) : null}
      {state.error ? (
        <div className="mt-3">
          <Notice tone="critical" title="Run failed">{state.error}</Notice>
        </div>
      ) : null}

      {transcript?.length ? (
        <div className="mt-3">
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">What it did, in order</p>
          <ol className="flex flex-col gap-1.5">
            {transcript.map((entry, index) => (
              <li key={`${entry.step}-${index}`} className="border-l-2 border-line pl-3 text-[12.5px] leading-snug">
                <span className="font-semibold">{entry.step}</span>
                <span className="text-muted"> — {entry.detail}</span>
                <span className="block text-[10.5px] text-faint">{formatDateTime(entry.at)}</span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </Card>
  );
}
