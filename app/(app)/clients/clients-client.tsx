"use client";

import { useActionState } from "react";
import {
  approveClientReportAction,
  buildClientReportAction,
  createClientAction,
  logTimeAction,
  markReportSentAction,
  saveCostRateAction,
  saveRetainerAction,
  setClientHealthAction,
  type ActionState,
} from "@/app/actions";
import { Field, Notice, buttonClass, inputClass, selectClass } from "@/components/ui";

function Result({ state, okTitle = "Done" }: { state: ActionState; okTitle?: string }) {
  if (state.error) return <Notice tone="critical" title="Not done">{state.error}</Notice>;
  if (state.message) return <Notice tone="positive" title={okTitle}>{state.message}</Notice>;
  return null;
}

export function NewClient({ companies }: { companies: { id: string; name: string }[] }) {
  const [state, run, pending] = useActionState<ActionState, FormData>(createClientAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr_auto] sm:items-end">
        <Field label="Company" hint="A client is a company you already hold, not a second copy of one.">
          <select name="companyId" className={selectClass} required>
            <option value="">Choose…</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Status">
          <select name="status" className={selectClass} defaultValue="active">
            <option value="onboarding">Onboarding</option>
            <option value="active">Active</option>
            <option value="prospective">Prospective</option>
          </select>
        </Field>
        <Field label="Started">
          <input name="startedAt" type="date" className={inputClass} />
        </Field>
        <button type="submit" disabled={pending || !companies.length} className={buttonClass("primary")}>
          {pending ? "Adding…" : "Add client"}
        </button>
      </form>
      {!companies.length ? (
        <p className="text-[11.5px] text-faint">
          Every company you hold is already a client. Import or add a company first.
        </p>
      ) : null}
      <Result state={state} okTitle="Client added" />
    </div>
  );
}

export function SetHealth({
  clientId,
  current,
  note,
}: {
  clientId: string;
  current: string;
  note: string | null;
}) {
  const [state, run, pending] = useActionState<ActionState, FormData>(setClientHealthAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="flex flex-col gap-3">
        <input type="hidden" name="clientId" value={clientId} />
        <Field label="How is this relationship?">
          <select name="health" className={selectClass} defaultValue={current}>
            <option value="not_assessed">Not assessed</option>
            <option value="good">Good</option>
            <option value="watch">Worth watching</option>
            <option value="at_risk">At risk</option>
          </select>
        </Field>
        <Field label="Why" hint="Your words. This is never computed from email volume or ticket counts.">
          <input name="healthNote" className={inputClass} defaultValue={note ?? ""} />
        </Field>
        <div>
          <button type="submit" disabled={pending} className={buttonClass()}>
            {pending ? "Recording…" : "Record"}
          </button>
        </div>
      </form>
      <Result state={state} okTitle="Recorded" />
    </div>
  );
}

export function NewRetainer({
  clientId,
  services,
}: {
  clientId: string;
  services: { id: string; name: string }[];
}) {
  const [state, run, pending] = useActionState<ActionState, FormData>(saveRetainerAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="flex flex-col gap-3">
        <input type="hidden" name="clientId" value={clientId} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name">
            <input name="name" className={inputClass} required placeholder="Monthly marketing retainer" />
          </Field>
          <Field label="Service">
            <select name="serviceId" className={selectClass} defaultValue="">
              <option value="">Not linked</option>
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Value (£)">
            <input name="amount" type="number" min={0} step="0.01" className={inputClass} required />
          </Field>
          <Field label="Billed">
            <select name="billingPeriod" className={selectClass} defaultValue="monthly">
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly</option>
              <option value="annual">Annually</option>
              <option value="one_off">One off</option>
            </select>
          </Field>
          <Field
            label="Hours included"
            hint="Leave blank if scoped by deliverable. Blank is not zero: a zero would read as permanently over."
          >
            <input name="includedHours" type="number" min={0} step="0.5" className={inputClass} />
          </Field>
          <Field label="Starts">
            <input name="startsOn" type="date" className={inputClass} required />
          </Field>
        </div>
        <Field label="In scope" hint="One per line.">
          <textarea name="scope" rows={3} className={inputClass} />
        </Field>
        <Field label="Explicitly out of scope" hint="One per line. This is the conversation you want on record.">
          <textarea name="outOfScope" rows={2} className={inputClass} />
        </Field>
        <div>
          <button type="submit" disabled={pending} className={buttonClass("primary")}>
            {pending ? "Saving…" : "Add retainer"}
          </button>
        </div>
      </form>
      <Result state={state} okTitle="Retainer" />
    </div>
  );
}

export function LogTime({
  clientId,
  deliverables,
  hasRate,
}: {
  clientId: string;
  deliverables: { id: string; title: string }[];
  hasRate: boolean;
}) {
  const [state, run, pending] = useActionState<ActionState, FormData>(logTimeAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="grid gap-3 sm:grid-cols-[1fr_1fr_1.4fr_auto] sm:items-end">
        <input type="hidden" name="clientId" value={clientId} />
        <Field label="Hours">
          <input name="hours" type="number" min={0.25} step={0.25} className={inputClass} required />
        </Field>
        <Field label="Date">
          <input name="workedOn" type="date" className={inputClass} required />
        </Field>
        <Field label="Against">
          <select name="deliverableId" className={selectClass} defaultValue="">
            <option value="">General work</option>
            {deliverables.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" disabled={pending} className={buttonClass()}>
          {pending ? "Logging…" : "Log"}
        </button>
        <div className="sm:col-span-4">
          <Field label="What you did">
            <input name="description" className={inputClass} />
          </Field>
        </div>
      </form>
      {!hasRate ? (
        <p className="text-[11.5px] leading-relaxed text-caution">
          No cost rate is on file for you, so this time cannot be costed and margin will stay withheld.
        </p>
      ) : null}
      <Result state={state} okTitle="Logged" />
    </div>
  );
}

export function SaveCostRate({ people }: { people: { id: string; name: string }[] }) {
  const [state, run, pending] = useActionState<ActionState, FormData>(saveCostRateAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="grid gap-3 sm:grid-cols-[1.4fr_1fr_1.4fr_auto] sm:items-end">
        <Field label="Applies to">
          <select name="userId" className={selectClass} defaultValue="">
            <option value="">Everyone, as a default</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Cost per hour (£)" hint="What the hour costs you, not what you bill.">
          <input name="hourlyCost" type="number" min={0} step="0.01" className={inputClass} required />
        </Field>
        <Field label="Note">
          <input name="note" className={inputClass} placeholder="Fully loaded, incl. overhead" />
        </Field>
        <button type="submit" disabled={pending} className={buttonClass("primary")}>
          {pending ? "Saving…" : "Save rate"}
        </button>
      </form>
      <Result state={state} okTitle="Rate saved" />
    </div>
  );
}

export function BuildReport({ clientId, clientName }: { clientId: string; clientName: string }) {
  const [state, run, pending] = useActionState<ActionState, FormData>(buildClientReportAction, {});
  const reportId = (state.data as { reportId?: string } | undefined)?.reportId;
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="grid gap-3 sm:grid-cols-2">
        <input type="hidden" name="clientId" value={clientId} />
        <Field label="Title">
          <input name="title" className={inputClass} defaultValue={`${clientName} — monthly report`} />
        </Field>
        <div />
        <Field label="Period from">
          <input name="periodStart" type="date" className={inputClass} required />
        </Field>
        <Field label="Period to">
          <input name="periodEnd" type="date" className={inputClass} required />
        </Field>
        <div className="sm:col-span-2">
          <Field
            label="Your commentary"
            hint="Optional, and yours. The platform assembles the figures; it does not narrate how the month went."
          >
            <textarea name="commentary" rows={3} className={inputClass} />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <button type="submit" disabled={pending} className={buttonClass("primary")}>
            {pending ? "Building…" : "Build report"}
          </button>
        </div>
      </form>
      {state.error ? <Notice tone="critical" title="Not built">{state.error}</Notice> : null}
      {state.message ? (
        <Notice tone="positive" title="Built">
          {state.message}{" "}
          {reportId ? (
            <a href={`/clients/reports/${reportId}`} className="font-medium text-accent underline">
              Open it
            </a>
          ) : null}
        </Notice>
      ) : null}
    </div>
  );
}

export function ApproveReport({ reportId }: { reportId: string }) {
  const [state, run, pending] = useActionState<ActionState, FormData>(approveClientReportAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run}>
        <input type="hidden" name="reportId" value={reportId} />
        <button type="submit" disabled={pending} className={buttonClass("primary")}>
          {pending ? "Approving…" : "Approve"}
        </button>
      </form>
      <Result state={state} okTitle="Approved" />
    </div>
  );
}

export function MarkSent({ reportId, blockedBy }: { reportId: string; blockedBy: string[] }) {
  const [state, run, pending] = useActionState<ActionState, FormData>(markReportSentAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="reportId" value={reportId} />
        <Field label="Sent to">
          <input name="sentTo" className={inputClass} placeholder="name@client.example" />
        </Field>
        <button type="submit" disabled={pending || blockedBy.length > 0} className={buttonClass()}>
          {pending ? "Recording…" : blockedBy.length ? "Cannot send yet" : "Record as sent"}
        </button>
      </form>
      <p className="text-[11.5px] leading-relaxed text-faint">
        This records that you sent it. The platform has no client-facing delivery channel, so it will not claim to
        have sent something it did not send.
      </p>
      {blockedBy.length ? (
        <Notice tone="caution" title="Not yet">
          <ul className="flex list-disc flex-col gap-1 pl-4">
            {blockedBy.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </Notice>
      ) : null}
      <Result state={state} okTitle="Recorded" />
    </div>
  );
}
