"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { importProspects, saveSearchAction, searchProspects, type ActionState } from "@/app/actions";
import type { SearchOutcome } from "@/lib/services/prospecting";
import {
  Badge,
  Card,
  CardHeader,
  Empty,
  Field,
  Notice,
  buttonClass,
  inputClass,
  selectClass,
  TableWrap,
  Td,
  Th,
} from "@/components/ui";
import { formatNumber } from "@/lib/format";

const EXAMPLES = [
  "Find 500 independent automotive businesses in Birmingham and Wolverhampton with 5-50 employees that could benefit from website development and digital marketing.",
  "Find accounting firms in the Midlands with 10-100 employees and identify their managing directors.",
  "Manufacturing companies in Coventry with turnover over £2m — I need the operations directors.",
  "Dental practices in Leeds and Sheffield using WordPress, owners only.",
];

const SENIORITIES = ["owner", "founder", "c_level", "partner", "director", "head", "manager", "senior"];
const DEPARTMENTS = ["executive", "marketing", "sales", "operations", "finance", "it", "hr", "product", "engineering"];

export function LeadFinder({
  lists,
  canImport,
  hasExternalProvider,
  initialPrompt,
}: {
  lists: { id: string; name: string }[];
  canImport: boolean;
  hasExternalProvider: boolean;
  /** A sentence typed on the home screen. Arrives unrun: the user still presses search. */
  initialPrompt?: string;
}) {
  const [mode, setMode] = useState<"prompt" | "filters">("prompt");
  const [prompt, setPrompt] = useState(initialPrompt?.trim() || EXAMPLES[0]);
  const [searchState, runSearch, searching] = useActionState<ActionState, FormData>(searchProspects, {});
  const [importState, runImport, importing] = useActionState<ActionState, FormData>(importProspects, {});
  const [saveState, runSave] = useActionState<ActionState, FormData>(saveSearchAction, {});
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const result = searchState.data as SearchOutcome | undefined;
  const rows = result?.rows ?? [];
  const newRows = rows.filter((r) => !r.alreadyHeld);

  const toggle = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const chosen = rows.filter((r) => selected.has(r.company.providerRecordId));
  // Ticking rows overrides the default, so a user can deliberately re-import
  // and re-list a company they already hold.
  const toImportRows = chosen.length ? chosen : newRows;
  const toImport = toImportRows.length;
  const importPayload = JSON.stringify(
    toImportRows.map((r) => ({ company: r.company, contacts: r.contacts })),
  );

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="mb-3 flex gap-1 rounded-card bg-inset p-1 text-[12.5px] font-medium">
          <button
            type="button"
            onClick={() => setMode("prompt")}
            className={`flex-1 rounded-full px-3 py-1.5 ${mode === "prompt" ? "bg-raised shadow-[var(--shadow-card)]" : "text-muted hover:text-ink"}`}
          >
            Describe who you want
          </button>
          <button
            type="button"
            onClick={() => setMode("filters")}
            className={`flex-1 rounded-full px-3 py-1.5 ${mode === "filters" ? "bg-raised shadow-[var(--shadow-card)]" : "text-muted hover:text-ink"}`}
          >
            Set filters by hand
          </button>
        </div>

        <form action={runSearch} className="flex flex-col gap-3">
          <input type="hidden" name="mode" value={mode} />

          {mode === "prompt" ? (
            <>
              <Field
                label="What are you looking for?"
                htmlFor="prompt"
                hint="Plain English. The filters it compiles to are shown with the results, along with anything it had to assume or could not express."
              >
                <textarea
                  id="prompt"
                  name="prompt"
                  rows={3}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  className={`${inputClass} resize-y leading-relaxed`}
                  placeholder="Find independent garages in the Black Country with 5–50 staff, and their owners"
                />
              </Field>
              <div className="flex flex-wrap gap-1.5">
                {EXAMPLES.map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => setPrompt(example)}
                    className="rounded-full border border-line bg-sunken px-2.5 py-1 text-left text-[11.5px] text-muted hover:border-accent hover:text-ink"
                  >
                    {example.length > 58 ? `${example.slice(0, 58)}…` : example}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Industries" htmlFor="industries" hint="Comma separated">
                <input id="industries" name="industries" className={inputClass} placeholder="Automotive, Trades" />
              </Field>
              <Field label="Cities" htmlFor="cities" hint="Comma separated">
                <input id="cities" name="cities" className={inputClass} placeholder="Birmingham, Wolverhampton" />
              </Field>
              <Field label="Countries" htmlFor="countries" hint="ISO codes, e.g. GB">
                <input id="countries" name="countries" className={inputClass} placeholder="GB" defaultValue="GB" />
              </Field>
              <Field label="Employees" htmlFor="employeeMin">
                <div className="flex items-center gap-2">
                  <input id="employeeMin" name="employeeMin" type="number" min={0} className={inputClass} placeholder="5" />
                  <span className="text-faint">to</span>
                  <input name="employeeMax" type="number" min={0} className={inputClass} placeholder="50" />
                </div>
              </Field>
              <Field label="Revenue (£)" htmlFor="revenueMin">
                <div className="flex items-center gap-2">
                  <input id="revenueMin" name="revenueMin" type="number" min={0} className={inputClass} placeholder="500000" />
                  <span className="text-faint">to</span>
                  <input name="revenueMax" type="number" min={0} className={inputClass} placeholder="5000000" />
                </div>
              </Field>
              <Field label="Technologies used" htmlFor="technologies" hint="Comma separated">
                <input id="technologies" name="technologies" className={inputClass} placeholder="WordPress" />
              </Field>
              <Field label="Technologies to exclude" htmlFor="excludeTechnologies">
                <input id="excludeTechnologies" name="excludeTechnologies" className={inputClass} placeholder="Shopify" />
              </Field>
              <Field label="Job titles" htmlFor="jobTitles" hint="Comma separated">
                <input id="jobTitles" name="jobTitles" className={inputClass} placeholder="Managing Director, Owner" />
              </Field>
              <Field label="Seniority" htmlFor="seniorities" hint="Comma separated">
                <input id="seniorities" name="seniorities" className={inputClass} placeholder={SENIORITIES.slice(0, 3).join(", ")} />
              </Field>
              <Field label="Department" htmlFor="departments" hint="Comma separated">
                <input id="departments" name="departments" className={inputClass} placeholder={DEPARTMENTS.slice(0, 3).join(", ")} />
              </Field>
              <Field label="Region" htmlFor="regions">
                <input id="regions" name="regions" className={inputClass} placeholder="West Midlands" />
              </Field>
              <Field label="Maximum results" htmlFor="limit">
                <input id="limit" name="limit" type="number" min={1} max={500} defaultValue={50} className={inputClass} />
              </Field>

              <div className="flex flex-col gap-1.5 sm:col-span-2 lg:col-span-3">
                <label className="flex items-center gap-2 text-[12.5px]">
                  <input type="checkbox" name="contactMatchMode" value="all" defaultChecked className="accent-[var(--accent)]" />
                  Contact must match every decision-maker criterion, not just one
                </label>
                <label className="flex items-center gap-2 text-[12.5px]">
                  <input type="checkbox" name="requireVerifiedEmail" className="accent-[var(--accent)]" />
                  Only companies with a verified email address
                </label>
                <label className="flex items-center gap-2 text-[12.5px]">
                  <input type="checkbox" name="hasWebsite" className="accent-[var(--accent)]" />
                  Only companies with a website on record
                </label>
                <label className="flex items-center gap-2 text-[12.5px]">
                  <input type="checkbox" name="includeCustomers" className="accent-[var(--accent)]" />
                  Include companies already marked as customers
                </label>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={searching} className={buttonClass("primary")}>
              {searching ? "Searching…" : "Search"}
            </button>
            {searchState.message ? <span className="text-[12.5px] text-muted">{searchState.message}</span> : null}
            {searchState.error ? <span className="text-[12.5px] text-critical">{searchState.error}</span> : null}
          </div>
        </form>
      </Card>

      {!hasExternalProvider && (
        <Notice tone="info" title="Searching your own records only">
          No licensed data provider is connected, so this searches companies and contacts you already hold. That is free
          and costs no credits, but it cannot discover a business you have never seen. Connect Apollo, ZoomInfo, Lusha
          or Crunchbase under{" "}
          <Link href="/settings/integrations" className="underline underline-offset-2">
            Integrations
          </Link>{" "}
          for real prospect discovery.
        </Notice>
      )}

      {result ? (
        <>
          {result.interpretation ? (
            <Card>
              <CardHeader
                title="How your request was read"
                description="Check this before you spend anything. Correct it by switching to the filter panel."
                action={<Badge tone={result.interpretation.engine === "ai" ? "info" : "neutral"}>{result.interpretation.engine === "ai" ? "AI" : "Rules"}</Badge>}
              />
              <p className="text-[13px] font-medium">{result.interpretation.summary}</p>
              <p className="mt-1 text-[12.5px] text-muted">
                <span className="font-semibold text-ink">Ideal customer profile: </span>
                {result.interpretation.icp}
              </p>

              {result.interpretation.assumptions.length > 0 && (
                <div className="mt-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">Assumed</p>
                  <ul className="mt-1 flex flex-col gap-1">
                    {result.interpretation.assumptions.map((a) => (
                      <li key={a} className="text-[12.5px] leading-snug text-muted">
                        {a}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {result.interpretation.unmapped.length > 0 && (
                <div className="mt-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-caution">
                    Could not be turned into a filter
                  </p>
                  <ul className="mt-1 flex flex-col gap-1">
                    {result.interpretation.unmapped.map((u) => (
                      <li key={u} className="text-[12.5px] leading-snug text-muted">
                        {u}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <details className="mt-3">
                <summary className="cursor-pointer text-[12px] text-faint hover:text-ink">
                  Show the compiled filters
                </summary>
                <pre className="mt-2 overflow-x-auto rounded-card border border-line bg-sunken p-3 font-mono text-[11.5px] leading-relaxed">
                  {JSON.stringify(result.filters, null, 2)}
                </pre>
              </details>
            </Card>
          ) : null}

          <Card>
            <CardHeader
              title={`${formatNumber(rows.length)} result${rows.length === 1 ? "" : "s"}`}
              description={
                <>
                  {formatNumber(result.totalAvailable)} match in total
                  {result.excludedCount > 0 ? `, ${formatNumber(result.excludedCount)} removed by your exclusion lists` : ""}
                  {result.duplicateCount > 0 ? `, ${formatNumber(result.duplicateCount)} duplicates merged` : ""}
                  {`, ${formatNumber(rows.length - newRows.length)} already held.`}
                </>
              }
              action={
                <div className="flex flex-wrap items-center gap-2">
                  {result.providerResults.map((p) => (
                    <Badge key={p.provider} tone={p.error ? "critical" : "neutral"} title={p.error ?? `${p.returned} returned`}>
                      {p.name}: {p.error ? "failed" : formatNumber(p.returned)}
                    </Badge>
                  ))}
                </div>
              }
            />

            {result.providerResults.some((p) => p.error) && (
              <div className="mb-3">
                <Notice tone="caution" title="A provider did not answer">
                  {result.providerResults
                    .filter((p) => p.error)
                    .map((p) => `${p.name}: ${p.error}`)
                    .join(" · ")}
                </Notice>
              </div>
            )}

            {result.unsupportedFilters.length > 0 && (
              <div className="mb-3">
                <Notice tone="info" title="Some filters could not be pushed to every provider">
                  {result.unsupportedFilters.join(", ")} were applied locally where possible. Results from providers that
                  cannot filter on them may be wider than you asked for.
                </Notice>
              </div>
            )}

            {!rows.length ? (
              <Empty
                title="Nothing matched"
                detail="Loosen a filter, or connect a licensed data provider to search beyond the records you already hold."
              />
            ) : (
              <>
                <TableWrap>
                  <thead>
                    <tr>
                      <Th className="w-8" />
                      <Th>Company</Th>
                      <Th align="right">Size</Th>
                      <Th>Location</Th>
                      <Th>Decision-makers</Th>
                      <Th>Why it matched</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.company.providerRecordId} className="align-top">
                        <Td>
                          <input
                            type="checkbox"
                            aria-label={`Select ${row.company.name}`}
                            checked={selected.has(row.company.providerRecordId)}
                            onChange={() => toggle(row.company.providerRecordId)}
                            className="mt-1 accent-[var(--accent)]"
                          />
                        </Td>
                        <Td>
                          <div className="font-medium">{row.company.name}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                            {row.company.industry ? <Badge tone="neutral">{row.company.industry}</Badge> : null}
                            {row.alreadyHeld ? <Badge tone="accent">Already held</Badge> : null}
                            {row.company.providers.map((p) => (
                              <Badge key={p} tone="neutral" title={`Supplied by ${p}`}>
                                {p}
                              </Badge>
                            ))}
                          </div>
                          {row.company.website ? (
                            <div className="mt-0.5 truncate text-[11.5px] text-faint">{row.company.website}</div>
                          ) : null}
                        </Td>
                        <Td align="right" className="tnum whitespace-nowrap">
                          {row.company.employeeCount ? `${row.company.employeeCount}` : <span className="text-faint">unknown</span>}
                        </Td>
                        <Td className="whitespace-nowrap">
                          {[row.company.city, row.company.region].filter(Boolean).join(", ") || (
                            <span className="text-faint">unknown</span>
                          )}
                        </Td>
                        <Td>
                          {row.contacts.length ? (
                            <ul className="flex flex-col gap-0.5">
                              {row.contacts.slice(0, 3).map((c) => (
                                <li key={c.providerRecordId} className="text-[12px]">
                                  <span className="font-medium">
                                    {[c.firstName, c.lastName].filter(Boolean).join(" ") || "Unnamed"}
                                  </span>
                                  {c.jobTitle ? <span className="text-muted"> — {c.jobTitle}</span> : null}
                                  {c.email ? (
                                    <Badge tone={c.emailStatus === "valid" ? "positive" : "neutral"}>
                                      {c.emailStatus === "valid" ? "verified" : "unverified"}
                                    </Badge>
                                  ) : null}
                                </li>
                              ))}
                              {row.contacts.length > 3 ? (
                                <li className="text-[11.5px] text-faint">+{row.contacts.length - 3} more</li>
                              ) : null}
                            </ul>
                          ) : (
                            <span className="text-[12px] text-faint">none held</span>
                          )}
                        </Td>
                        <Td className="max-w-[320px]">
                          <ul className="flex flex-col gap-0.5">
                            {row.matchReasons.map((reason) => (
                              <li key={reason} className="text-[11.5px] leading-snug text-muted">
                                {reason}
                              </li>
                            ))}
                            {row.unknowns.map((u) => (
                              <li key={u} className="text-[11.5px] leading-snug text-caution">
                                {u}
                              </li>
                            ))}
                          </ul>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </TableWrap>

                <div className="mt-4 flex flex-col gap-3 border-t border-line pt-4">
                  <div className="rounded-card border border-line bg-sunken p-3">
                    <p className="text-[12px] font-semibold">
                      {toImport === 0
                        ? "Every result is already in your database — nothing to import"
                        : `Importing ${formatNumber(toImport)} record${toImport === 1 ? "" : "s"} would cost ${formatNumber(result.importEstimate.total)} credits`}
                    </p>
                    {result.importEstimate.lines.length ? (
                      <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[11.5px] text-muted">
                        {result.importEstimate.lines.map((line) => (
                          <li key={line.operation} className="tnum">
                            {line.label}: {formatNumber(line.quantity)} × {line.costPerUnit} ={" "}
                            {formatNumber(line.subtotal)}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-1 text-[11.5px] text-muted">
                        These records come from your own database, so importing them is free.
                      </p>
                    )}
                    <p className="mt-1 text-[11.5px] text-muted">
                      {formatNumber(result.importEstimate.available)} credits available.
                      {!result.importEstimate.sufficient
                        ? ` You are ${formatNumber(result.importEstimate.shortfall)} short.`
                        : ""}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-end gap-3">
                    <form action={runImport} className="flex flex-wrap items-end gap-2">
                      <input type="hidden" name="payload" value={importPayload} />
                      <Field label="Add to list" htmlFor="listId">
                        <select id="listId" name="listId" className={selectClass} defaultValue="">
                          <option value="">Create a new list…</option>
                          {lists.map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.name}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label="New list name" htmlFor="listName">
                        <input id="listName" name="listName" className={inputClass} placeholder="West Midlands garages" />
                      </Field>
                      <button
                        type="submit"
                        disabled={importing || !canImport || !result.importEstimate.sufficient || toImport === 0}
                        className={buttonClass("primary")}
                        title={
                          toImport === 0
                            ? "Every result is already in your database. Tick a row to add it to a list anyway."
                            : !canImport
                              ? "You do not have permission to import prospect data"
                              : !result.importEstimate.sufficient
                                ? "Not enough credits"
                                : undefined
                        }
                      >
                        {importing ? "Importing…" : toImport === 0 ? "Nothing new to import" : `Import ${formatNumber(toImport)}`}
                      </button>
                    </form>

                    <form action={runSave} className="flex flex-wrap items-end gap-2">
                      <input type="hidden" name="filters" value={JSON.stringify(result.filters)} />
                      <input type="hidden" name="prompt" value={mode === "prompt" ? prompt : ""} />
                      <input type="hidden" name="resultCount" value={rows.length} />
                      <Field label="Save this search as" htmlFor="searchName">
                        <input id="searchName" name="name" className={inputClass} placeholder="Midlands garages" />
                      </Field>
                      <button type="submit" className={buttonClass()}>
                        Save search
                      </button>
                    </form>
                  </div>

                  {importState.message ? (
                    <Notice tone="positive" title="Imported">
                      {importState.message}
                    </Notice>
                  ) : null}
                  {importState.error ? (
                    <Notice tone="critical" title="Import failed">
                      {importState.error}
                    </Notice>
                  ) : null}
                  {saveState.message ? <p className="text-[12.5px] text-positive">{saveState.message}</p> : null}
                  {saveState.error ? <p className="text-[12.5px] text-critical">{saveState.error}</p> : null}
                </div>
              </>
            )}
          </Card>
        </>
      ) : null}
    </div>
  );
}
