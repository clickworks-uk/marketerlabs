"use client";

import { useActionState } from "react";
import { runBrandAuditAction, type ActionState } from "@/app/actions";
import { Notice, buttonClass } from "@/components/ui";

export function RunAudit({ hasWebsite }: { hasWebsite: boolean }) {
  const [state, run, pending] = useActionState<ActionState, FormData>(runBrandAuditAction, {});

  return (
    <div className="flex flex-col gap-2">
      <form action={run}>
        <button type="submit" disabled={pending} className={buttonClass("primary")}>
          {pending ? "Reading your site…" : hasWebsite ? "Run the audit" : "Run the audit (no website set)"}
        </button>
      </form>
      {state.message ? <Notice tone="positive" title="Audit finished">{state.message}</Notice> : null}
      {state.error ? <Notice tone="critical" title="Audit failed">{state.error}</Notice> : null}
    </div>
  );
}
