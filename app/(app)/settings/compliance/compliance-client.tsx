"use client";

import { useActionState } from "react";
import { createDsarAction, type ActionState } from "@/app/actions";
import { Card, CardHeader, Field, Notice, buttonClass, inputClass, selectClass } from "@/components/ui";

export function DsarForm({ canErase }: { canErase: boolean }) {
  const [state, submit, pending] = useActionState<ActionState, FormData>(createDsarAction, {});
  const exported = state.data as { contacts: unknown[]; provenance: unknown[]; messages: unknown[] } | undefined;

  return (
    <Card>
      <CardHeader
        title="Data subject requests"
        description="An access request assembles everything held. An erasure request removes the personal data and keeps a suppression entry, so the same person cannot be re-imported and mailed next week."
      />
      <form action={submit} className="flex flex-wrap items-end gap-2">
        <div className="min-w-[220px] flex-1">
          <Field label="Email address" htmlFor="subjectEmail">
            <input id="subjectEmail" name="subjectEmail" type="email" required className={inputClass} placeholder="someone@example.com" />
          </Field>
        </div>
        <Field label="Request type" htmlFor="dsarType">
          <select id="dsarType" name="type" className={selectClass}>
            <option value="access">Access — show me what you hold</option>
            <option value="erasure">Erasure — delete my data</option>
          </select>
        </Field>
        <button type="submit" disabled={pending} className={buttonClass("primary")}>
          {pending ? "Working…" : "Process request"}
        </button>
      </form>

      {state.message ? (
        <div className="mt-3">
          <Notice tone="positive" title="Request processed">{state.message}</Notice>
        </div>
      ) : null}
      {state.error ? (
        <div className="mt-3">
          <Notice tone="critical" title="Could not process">{state.error}</Notice>
        </div>
      ) : null}

      {exported ? (
        <details className="mt-3" open>
          <summary className="cursor-pointer text-[12px] font-semibold">Everything held about this person</summary>
          <pre className="mt-2 max-h-[320px] overflow-auto rounded-card border border-line bg-sunken p-3 font-mono text-[11px] leading-relaxed">
            {JSON.stringify(exported, null, 2)}
          </pre>
          <p className="mt-1 text-[11px] text-faint">
            This is the export to give the data subject. It includes every field held, where each came from, and every
            message exchanged.
          </p>
        </details>
      ) : null}

      {!canErase ? (
        <p className="mt-2 text-[11.5px] text-caution">
          You do not have permission to erase data in this organisation, so only access requests will complete.
        </p>
      ) : null}
    </Card>
  );
}
