"use client";

import { useActionState } from "react";
import { importCrmCsvAction, type ActionState } from "@/app/actions";
import { Badge, Card, CardHeader, Field, Notice, buttonClass, inputClass } from "@/components/ui";

/**
 * CSV import into the CRM.
 *
 * Separate from the enrichment upload on purpose: this writes only what is in
 * the file and charges nothing, where enrichment pays providers to fill gaps.
 */
export function CrmImport() {
  const [state, run, pending] = useActionState<ActionState, FormData>(importCrmCsvAction, {});
  const result = state.data as { unmapped: string[] } | undefined;

  return (
    <Card>
      <CardHeader
        title="Import a CSV"
        description="Companies and contacts, matched on email address and registrable domain so re-importing a longer export does not duplicate anything."
      />
      <form action={run} className="flex flex-col gap-3">
        <Field
          label="CSV file"
          htmlFor="crmFile"
          hint="Columns are matched automatically. Company, Website, First Name, Last Name, Job Title, Email, Phone, Industry, City and Postcode are all understood."
        >
          <input id="crmFile" name="file" type="file" accept=".csv,text/csv" required className={inputClass} />
        </Field>
        <Field label="Also add to a new list" htmlFor="crmListName">
          <input id="crmListName" name="listName" className={inputClass} placeholder="Optional list name" />
        </Field>
        <label className="flex items-start gap-2 text-[12.5px]">
          <input type="checkbox" name="markAsCustomers" className="mt-0.5 accent-[var(--accent)]" />
          <span>
            These are existing customers
            <span className="block text-[11px] text-faint">
              Marks every company as a customer, which keeps them out of prospecting searches by default.
            </span>
          </span>
        </label>
        <div>
          <button type="submit" disabled={pending} className={buttonClass("primary")}>
            {pending ? "Importing…" : "Import"}
          </button>
        </div>
      </form>

      {state.message ? (
        <div className="mt-3">
          <Notice tone="positive" title="Imported">
            {state.message}
          </Notice>
        </div>
      ) : null}
      {state.error ? (
        <div className="mt-3">
          <Notice tone="critical" title="Import failed">
            {state.error}
          </Notice>
        </div>
      ) : null}
      {result?.unmapped.length ? (
        <p className="mt-2 text-[11.5px] text-muted">
          Columns ignored:{" "}
          {result.unmapped.map((header) => (
            <Badge key={header} tone="neutral">
              {header}
            </Badge>
          ))}
        </p>
      ) : null}
    </Card>
  );
}
