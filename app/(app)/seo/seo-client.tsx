"use client";

import { useActionState } from "react";
import {
  runCrawlAction,
  saveKeywordAction,
  saveSeoSiteAction,
  type ActionState,
} from "@/app/actions";
import { Field, Notice, buttonClass, inputClass, selectClass } from "@/components/ui";

function Result({ state, okTitle = "Done" }: { state: ActionState; okTitle?: string }) {
  if (state.error) return <Notice tone="critical" title="Not done">{state.error}</Notice>;
  if (state.message) return <Notice tone="positive" title={okTitle}>{state.message}</Notice>;
  return null;
}

export function AddSite({ clients }: { clients: { id: string; name: string }[] }) {
  const [state, run, pending] = useActionState<ActionState, FormData>(saveSeoSiteAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="grid gap-3 sm:grid-cols-[2fr_1.2fr_1.2fr_auto] sm:items-end">
        <Field label="Address">
          <input name="origin" className={inputClass} required placeholder="https://example.co.uk" />
        </Field>
        <Field label="Label" hint="Optional.">
          <input name="label" className={inputClass} placeholder="Main site" />
        </Field>
        <Field label="Belongs to">
          <select name="clientId" className={selectClass} defaultValue="">
            <option value="">Us</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" disabled={pending} className={buttonClass("primary")}>
          {pending ? "Adding…" : "Add site"}
        </button>
      </form>
      <Result state={state} okTitle="Site added" />
    </div>
  );
}

export function RunCrawl({ siteId, origin }: { siteId: string; origin: string }) {
  const [state, run, pending] = useActionState<ActionState, FormData>(runCrawlAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="siteId" value={siteId} />
        <Field label="Pages at most">
          <select name="maxPages" className={selectClass} defaultValue="25">
            <option value="10">10</option>
            <option value="25">25</option>
            <option value="50">50</option>
            <option value="100">100</option>
          </select>
        </Field>
        <button type="submit" disabled={pending} className={buttonClass("primary")}>
          {pending ? "Crawling…" : "Crawl now"}
        </button>
      </form>
      <p className="text-[11.5px] leading-relaxed text-faint">
        Reads {origin} as a search engine would, one page at a time with a pause between requests. robots.txt is
        honoured, and if it cannot be read the crawl stops rather than assuming it is welcome.
      </p>
      <Result state={state} okTitle="Crawl finished" />
    </div>
  );
}

export function AddKeyword({
  sites,
  providerConnected,
}: {
  sites: { id: string; origin: string }[];
  providerConnected: boolean;
}) {
  const [state, run, pending] = useActionState<ActionState, FormData>(saveKeywordAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr_1.4fr_auto] sm:items-end">
        <Field label="Term">
          <input name="term" className={inputClass} required placeholder="website design birmingham" />
        </Field>
        <Field label="Intent">
          <select name="intent" className={selectClass} defaultValue="unknown">
            <option value="unknown">Not sure</option>
            <option value="informational">Informational</option>
            <option value="commercial">Commercial</option>
            <option value="transactional">Transactional</option>
            <option value="navigational">Navigational</option>
          </select>
        </Field>
        <Field label="Market" hint="A volume with no market means nothing.">
          <input name="market" className={inputClass} defaultValue="GB" />
        </Field>
        <Field label="Page meant to rank">
          <input name="targetUrl" className={inputClass} placeholder="https://" />
        </Field>
        <button type="submit" disabled={pending} className={buttonClass("primary")}>
          {pending ? "Adding…" : "Track"}
        </button>
        {sites.length ? <input type="hidden" name="siteId" value={sites[0].id} /> : null}
      </form>
      {!providerConnected ? (
        <p className="text-[11.5px] leading-relaxed text-faint">
          The term is yours to record and costs nothing. Its search volume, difficulty and your position are
          products sold by data companies, and will stay blank until one is connected.
        </p>
      ) : null}
      <Result state={state} okTitle="Tracking" />
    </div>
  );
}
