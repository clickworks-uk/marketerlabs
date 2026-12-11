"use client";

import { useActionState } from "react";
import {
  approvePieceAction,
  draftPieceAction,
  publishPieceAction,
  recordMetricAction,
  refreshTopicsAction,
  savePieceBodyAction,
  type ActionState,
} from "@/app/actions";
import { Field, Notice, buttonClass, inputClass, selectClass } from "@/components/ui";

function Result({ state, okTitle = "Done" }: { state: ActionState; okTitle?: string }) {
  if (state.error) return <Notice tone="critical" title="Not done">{state.error}</Notice>;
  if (state.message) return <Notice tone="positive" title={okTitle}>{state.message}</Notice>;
  return null;
}

export function RefreshTopics({ questionCount }: { questionCount: number }) {
  const [state, run, pending] = useActionState<ActionState, FormData>(refreshTopicsAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run}>
        <button type="submit" disabled={pending} className={buttonClass("primary")}>
          {pending ? "Looking…" : "Find topics"}
        </button>
      </form>
      <p className="text-[11.5px] leading-relaxed text-faint">
        Reads your services, your brand pillars and{" "}
        {questionCount === 0
          ? "any questions prospects have asked in replies"
          : `the ${questionCount} ${questionCount === 1 ? "question" : "questions"} prospects have actually asked in replies`}
        . Anything a model adds on top is marked as an idea rather than a finding.
      </p>
      <Result state={state} okTitle="Topics" />
    </div>
  );
}

export function DraftPiece({
  pieceId,
  hasBrief,
  cost,
  aiAvailable,
}: {
  pieceId: string;
  hasBrief: boolean;
  cost: number;
  aiAvailable: boolean;
}) {
  const [state, run, pending] = useActionState<ActionState, FormData>(draftPieceAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="flex flex-col gap-2">
        <input type="hidden" name="pieceId" value={pieceId} />
        <Field label="What changed" hint="Kept with the version, so the history reads as a history.">
          <input name="note" className={inputClass} placeholder="First pass" />
        </Field>
        <button type="submit" disabled={pending} className={buttonClass("primary")}>
          {pending ? "Writing…" : aiAvailable ? `Write a draft · ${cost} credits` : "Build an outline from the brief"}
        </button>
      </form>
      <p className="text-[11.5px] leading-relaxed text-faint">
        {!aiAvailable ? (
          <>
            No model is configured, so this produces a structured outline from your brief rather than prose. A
            template cannot write an article you could honestly publish, so it does not try.
          </>
        ) : !hasBrief ? (
          <>This piece has no brief, so you will get an outline. Write a brief first to get a draft.</>
        ) : (
          <>
            The model is handed only the claims your brief recorded as substantiated. Anything it cannot write
            without inventing something is left out and listed back to you.
          </>
        )}
      </p>
      <Result state={state} okTitle="Draft" />
    </div>
  );
}

export function EditBody({
  pieceId,
  title,
  body,
}: {
  pieceId: string;
  title: string;
  body: string;
}) {
  const [state, run, pending] = useActionState<ActionState, FormData>(savePieceBodyAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="flex flex-col gap-3">
        <input type="hidden" name="pieceId" value={pieceId} />
        <Field label="Title">
          <input name="title" className={inputClass} defaultValue={title} />
        </Field>
        <Field label="Body" hint="Markdown. Saving re-checks it against your brand and clears any approval.">
          <textarea
            name="body"
            defaultValue={body}
            rows={24}
            className={`${inputClass} font-mono text-[12.5px] leading-relaxed`}
          />
        </Field>
        <div>
          <button type="submit" disabled={pending} className={buttonClass("primary")}>
            {pending ? "Saving and re-checking…" : "Save and re-check"}
          </button>
        </div>
      </form>
      <Result state={state} okTitle="Saved" />
    </div>
  );
}

export function ApprovePiece({ pieceId, blockedBy }: { pieceId: string; blockedBy: string[] }) {
  const [state, run, pending] = useActionState<ActionState, FormData>(approvePieceAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run}>
        <input type="hidden" name="pieceId" value={pieceId} />
        <button type="submit" disabled={pending || blockedBy.length > 0} className={buttonClass("primary")}>
          {pending ? "Approving…" : blockedBy.length ? "Cannot approve yet" : "Approve"}
        </button>
      </form>
      {blockedBy.length ? (
        <Notice tone="caution" title="Resolve these first">
          <ul className="flex list-disc flex-col gap-1 pl-4">
            {blockedBy.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </Notice>
      ) : null}
      <Result state={state} okTitle="Approved" />
    </div>
  );
}

export function PublishPiece({ pieceId, blockedBy }: { pieceId: string; blockedBy: string[] }) {
  const [state, run, pending] = useActionState<ActionState, FormData>(publishPieceAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="flex flex-col gap-3">
        <input type="hidden" name="pieceId" value={pieceId} />
        <Field label="Where it went">
          <select name="channel" className={selectClass} defaultValue="website">
            <option value="website">Your website</option>
            <option value="linkedin">LinkedIn</option>
            <option value="email_newsletter">Email newsletter</option>
            <option value="outbound_sequence">An outbound sequence</option>
            <option value="other">Somewhere else</option>
          </select>
        </Field>
        <Field label="Address" hint="So performance figures can be tied to something real.">
          <input name="publishedUrl" className={inputClass} placeholder="https://" />
        </Field>
        <button type="submit" disabled={pending || blockedBy.length > 0} className={buttonClass()}>
          {pending ? "Recording…" : blockedBy.length ? "Cannot publish yet" : "Mark as published"}
        </button>
      </form>
      {blockedBy.length ? (
        <Notice tone="caution" title="Not yet">
          <ul className="flex list-disc flex-col gap-1 pl-4">
            {blockedBy.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </Notice>
      ) : null}
      <Result state={state} okTitle="Published" />
    </div>
  );
}

export function RecordMetric({ pieces }: { pieces: { id: string; title: string }[] }) {
  const [state, run, pending] = useActionState<ActionState, FormData>(recordMetricAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="grid gap-3 sm:grid-cols-2">
        <Field label="Piece">
          <select name="pieceId" className={selectClass} required>
            {pieces.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Metric">
          <select name="metric" className={selectClass} defaultValue="views">
            <option value="views">Views</option>
            <option value="unique_visitors">Unique visitors</option>
            <option value="reads">Reads</option>
            <option value="shares">Shares</option>
            <option value="comments">Comments</option>
            <option value="conversions">Conversions</option>
            <option value="enquiries">Enquiries</option>
            <option value="backlinks">Backlinks</option>
          </select>
        </Field>
        <Field label="Value">
          <input name="value" type="number" min={0} step={1} className={inputClass} required />
        </Field>
        <Field label="Where it came from" hint="Required. A figure of unknown origin is worse than none.">
          <select name="source" className={selectClass} defaultValue="entered_by_hand">
            <option value="entered_by_hand">Typed in from a dashboard</option>
            <option value="provider_api">Read from an API</option>
            <option value="measured_here">Measured by this platform</option>
          </select>
        </Field>
        <Field label="How much weight it carries">
          <select name="reliability" className={selectClass} defaultValue="reported_by_platform">
            <option value="measured">Measured — your own analytics</option>
            <option value="reported_by_platform">Reported by the platform</option>
            <option value="estimated">Estimated</option>
          </select>
        </Field>
        <Field label="Provider" hint="Optional.">
          <input name="providerName" className={inputClass} placeholder="LinkedIn" />
        </Field>
        <Field label="Period from">
          <input name="periodStart" type="date" className={inputClass} required />
        </Field>
        <Field label="Period to">
          <input name="periodEnd" type="date" className={inputClass} required />
        </Field>
        <div className="sm:col-span-2">
          <button type="submit" disabled={pending} className={buttonClass("primary")}>
            {pending ? "Recording…" : "Record figure"}
          </button>
        </div>
      </form>
      <Result state={state} okTitle="Recorded" />
    </div>
  );
}
