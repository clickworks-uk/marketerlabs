"use client";

import { useActionState } from "react";
import { recordReplyAction, type ActionState } from "@/app/actions";
import { Card, CardHeader, Field, Notice, buttonClass, inputClass } from "@/components/ui";

/**
 * Records an inbound reply by hand. This is how a reply enters the system when
 * no mailbox is connected to poll, and it is also the quickest way to see how
 * the classification rules behave on a given message.
 */
export function RecordReply() {
  const [state, record, pending] = useActionState<ActionState, FormData>(recordReplyAction, {});

  return (
    <Card>
      <CardHeader
        title="Record a reply"
        description="Paste a reply to see how it is classified. Opt-outs and bounces are decided by rules alone and cannot be overturned by the model."
      />
      <form action={record} className="flex flex-col gap-2">
        <Field label="From" htmlFor="fromAddress" hint="Must match a contact you hold for the thread to attach.">
          <input id="fromAddress" name="fromAddress" type="email" required className={inputClass} placeholder="owner@example-brierley-motors.test" />
        </Field>
        <Field label="Subject" htmlFor="subject">
          <input id="subject" name="subject" className={inputClass} placeholder="Re: your email" />
        </Field>
        <Field label="Message" htmlFor="body">
          <textarea id="body" name="body" rows={4} required className={`${inputClass} resize-y`} placeholder="Thanks for getting in touch — happy to have a quick call next week." />
        </Field>
        <div>
          <button type="submit" disabled={pending} className={buttonClass("primary")}>
            {pending ? "Classifying…" : "Record and classify"}
          </button>
        </div>
      </form>
      {state.message ? (
        <div className="mt-3">
          <Notice tone="positive" title="Recorded">{state.message}</Notice>
        </div>
      ) : null}
      {state.error ? (
        <div className="mt-3">
          <Notice tone="critical" title="Could not record">{state.error}</Notice>
        </div>
      ) : null}
    </Card>
  );
}
