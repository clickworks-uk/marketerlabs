"use client";

import { useActionState } from "react";
import { addDomainAction, type ActionState } from "@/app/actions";
import { Card, CardHeader, Field, Notice, buttonClass, inputClass } from "@/components/ui";

export function AddDomain({ canManage }: { canManage: boolean }) {
  const [state, add, pending] = useActionState<ActionState, FormData>(addDomainAction, {});

  return (
    <Card>
      <CardHeader
        title="Add a sending domain"
        description="Its SPF, DKIM and DMARC are checked against live DNS as soon as it is added."
      />
      <form action={add} className="flex flex-wrap items-end gap-2">
        <Field label="Domain" htmlFor="domain" hint="The domain your from-address uses.">
          <input id="domain" name="domain" required className={inputClass} placeholder="outbound.yourfirm.co.uk" />
        </Field>
        <button type="submit" disabled={pending || !canManage} className={buttonClass("primary")}>
          {pending ? "Checking DNS…" : "Add and check"}
        </button>
      </form>
      {state.message ? (
        <div className="mt-3">
          <Notice tone="info" title="Added">{state.message}</Notice>
        </div>
      ) : null}
      {state.error ? (
        <div className="mt-3">
          <Notice tone="critical" title="Could not add">{state.error}</Notice>
        </div>
      ) : null}
    </Card>
  );
}
