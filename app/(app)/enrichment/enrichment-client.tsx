"use client";

import { useActionState, useState } from "react";
import { previewCsvAction, runEnrichmentAction, type ActionState } from "@/app/actions";
import { Badge, Card, CardHeader, Field, Notice, TableWrap, Td, Th, buttonClass, inputClass, selectClass } from "@/components/ui";
import { formatNumber } from "@/lib/format";
import type { CostEstimate } from "@/lib/credits";

const WANTED_FIELDS = [
  { value: "email", label: "Business email", note: "billable" },
  { value: "phone", label: "Phone number", note: "billable" },
  { value: "jobTitle", label: "Job title", note: "" },
  { value: "linkedinUrl", label: "LinkedIn profile", note: "" },
  { value: "industry", label: "Industry", note: "billable" },
  { value: "employeeCount", label: "Employee count", note: "billable" },
  { value: "description", label: "Company description", note: "billable" },
  { value: "technologies", label: "Technologies", note: "billable" },
];

interface Preview {
  fileName: string;
  rowCount: number;
  headers: string[];
  mapping: { mapped: Record<string, string>; unmapped: string[] };
  problems: { line: number; detail: string }[];
  sample: Record<string, string>[];
  estimate: CostEstimate;
  wanted: string[];
  rows: Record<string, string>[];
}

export function EnrichmentUpload({ lists, canPurchase }: { lists: { id: string; name: string }[]; canPurchase: boolean }) {
  const [previewState, preview, previewing] = useActionState<ActionState, FormData>(previewCsvAction, {});
  const [runState, run, running] = useActionState<ActionState, FormData>(runEnrichmentAction, {});
  const [wanted, setWanted] = useState<string[]>(["email", "jobTitle"]);

  const data = previewState.data as Preview | undefined;

  const toggle = (value: string) =>
    setWanted((current) => (current.includes(value) ? current.filter((v) => v !== value) : [...current, value]));

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader
          title="Upload a CSV"
          description="Columns are matched automatically against the fields we understand. Nothing is charged until you confirm the estimate on the next step."
        />
        <form action={preview} className="flex flex-col gap-3">
          <Field label="CSV file" htmlFor="file" hint="Up to 8 MB. Quoted fields, embedded commas and CRLF line endings are all handled.">
            <input id="file" name="file" type="file" accept=".csv,text/csv" required className={inputClass} />
          </Field>

          <fieldset>
            <legend className="mb-1.5 text-[12px] font-semibold text-muted">What should be filled in?</legend>
            <div className="flex flex-wrap gap-1.5">
              {WANTED_FIELDS.map((field) => (
                <label
                  key={field.value}
                  className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] ${
                    wanted.includes(field.value) ? "border-accent bg-accent-soft text-accent" : "border-line bg-raised text-muted"
                  }`}
                >
                  <input
                    type="checkbox"
                    name="wanted"
                    value={field.value}
                    checked={wanted.includes(field.value)}
                    onChange={() => toggle(field.value)}
                    className="sr-only"
                  />
                  {field.label}
                  {field.note ? <span className="text-[10px] uppercase tracking-wide opacity-70">{field.note}</span> : null}
                </label>
              ))}
            </div>
          </fieldset>

          <div>
            <button type="submit" disabled={previewing} className={buttonClass("primary")}>
              {previewing ? "Reading…" : "Read the file"}
            </button>
          </div>
          {previewState.error ? <Notice tone="critical" title="Could not read that file">{previewState.error}</Notice> : null}
        </form>
      </Card>

      {data ? (
        <Card>
          <CardHeader
            title={`${data.fileName}: ${formatNumber(data.rowCount)} rows`}
            description="Check the column matching and the estimate before anything is spent."
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">Columns understood</p>
              {Object.keys(data.mapping.mapped).length ? (
                <ul className="flex flex-col gap-1">
                  {Object.entries(data.mapping.mapped).map(([field, header]) => (
                    <li key={field} className="flex items-center justify-between gap-2 text-[12px]">
                      <span className="font-mono text-faint">{header}</span>
                      <span className="text-faint">→</span>
                      <span className="font-medium">{field}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[12.5px] text-critical">
                  None of the columns were recognised. Rename them to something like &quot;Company&quot;, &quot;Email&quot;,
                  &quot;First Name&quot;.
                </p>
              )}
            </div>
            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">Columns ignored</p>
              {data.mapping.unmapped.length ? (
                <div className="flex flex-wrap gap-1">
                  {data.mapping.unmapped.map((h) => (
                    <Badge key={h} tone="neutral">
                      {h}
                    </Badge>
                  ))}
                </div>
              ) : (
                <p className="text-[12.5px] text-muted">Every column was matched.</p>
              )}
              {data.problems.length > 0 && (
                <div className="mt-2">
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-caution">Rows with problems</p>
                  <ul className="flex flex-col gap-0.5">
                    {data.problems.slice(0, 5).map((p) => (
                      <li key={p.line} className="text-[11.5px] text-muted">
                        Line {p.line}: {p.detail}
                      </li>
                    ))}
                    {data.problems.length > 5 ? (
                      <li className="text-[11.5px] text-faint">+{data.problems.length - 5} more</li>
                    ) : null}
                  </ul>
                </div>
              )}
            </div>
          </div>

          {data.sample.length > 0 && (
            <details className="mt-3">
              <summary className="cursor-pointer text-[12px] text-faint hover:text-ink">First few rows as read</summary>
              <div className="mt-2">
                <TableWrap>
                  <thead>
                    <tr>
                      {Object.keys(data.sample[0])
                        .filter((k) => k !== "__raw")
                        .map((k) => (
                          <Th key={k}>{k}</Th>
                        ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.sample.map((row, index) => (
                      <tr key={index}>
                        {Object.entries(row)
                          .filter(([k]) => k !== "__raw")
                          .map(([k, v]) => (
                            <Td key={k} className="font-mono text-[11px]">
                              {v}
                            </Td>
                          ))}
                      </tr>
                    ))}
                  </tbody>
                </TableWrap>
              </div>
            </details>
          )}

          <div className="mt-4 rounded-card border border-line bg-sunken p-3">
            <p className="text-[12.5px] font-semibold">
              Estimated cost: <span className="tnum">{formatNumber(data.estimate.total)}</span> credits
            </p>
            {data.estimate.lines.length ? (
              <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[11.5px] text-muted">
                {data.estimate.lines.map((line) => (
                  <li key={line.operation} className="tnum">
                    {line.label}: {formatNumber(line.quantity)} × {line.costPerUnit} = {formatNumber(line.subtotal)}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-[11.5px] text-muted">
                No paid data provider is connected, so this job will match against your own records only and cost nothing.
              </p>
            )}
            <p className="mt-1.5 text-[11.5px] text-muted">
              {formatNumber(data.estimate.available)} credits available.{" "}
              <strong>You are only charged for fields a provider actually returns.</strong> Records that come back
              &quot;not found&quot; or that fail cost nothing, and the unused reservation is released when the job ends.
            </p>
            {!data.estimate.sufficient ? (
              <p className="mt-1 text-[12px] font-semibold text-critical">
                Not enough credits — you are {formatNumber(data.estimate.shortfall)} short.
              </p>
            ) : null}
          </div>

          <form action={run} className="mt-3 flex flex-wrap items-end gap-2">
            <input type="hidden" name="rows" value={JSON.stringify(data.rows)} />
            {data.wanted.map((w) => (
              <input key={w} type="hidden" name="wanted" value={w} />
            ))}
            <Field label="Job name" htmlFor="jobName">
              <input id="jobName" name="name" className={inputClass} defaultValue={data.fileName.replace(/\.csv$/i, "")} />
            </Field>
            <Field label="Add results to list" htmlFor="targetListId">
              <select id="targetListId" name="targetListId" className={selectClass} defaultValue="">
                <option value="">Do not add to a list</option>
                {lists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </Field>
            <button
              type="submit"
              disabled={running || !canPurchase || !data.estimate.sufficient}
              className={buttonClass("primary")}
              title={!canPurchase ? "You do not have permission to run paid enrichment" : undefined}
            >
              {running ? "Running…" : `Enrich ${formatNumber(data.rowCount)} records`}
            </button>
          </form>
          {runState.error ? <div className="mt-2"><Notice tone="critical" title="Job failed to start">{runState.error}</Notice></div> : null}
        </Card>
      ) : null}
    </div>
  );
}
