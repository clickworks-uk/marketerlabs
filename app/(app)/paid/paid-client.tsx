"use client";

import { useActionState } from "react";
import {
  linkConversionAction,
  recordCreativeResultAction,
  recordSpendAction,
  saveAdAccountAction,
  saveAdCampaignAction,
  saveCreativeAction,
  type ActionState,
} from "@/app/actions";
import { Field, Notice, buttonClass, inputClass, selectClass } from "@/components/ui";

function Result({ state, okTitle = "Done" }: { state: ActionState; okTitle?: string }) {
  if (state.error) return <Notice tone="critical" title="Not done">{state.error}</Notice>;
  if (state.message) return <Notice tone="positive" title={okTitle}>{state.message}</Notice>;
  return null;
}

export function AddAccount({ clients }: { clients: { id: string; name: string }[] }) {
  const [state, run, pending] = useActionState<ActionState, FormData>(saveAdAccountAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="grid gap-3 sm:grid-cols-[1.4fr_1fr_1.2fr_auto] sm:items-end">
        <Field label="Account name">
          <input name="name" className={inputClass} required placeholder="Clickworks — Google Ads" />
        </Field>
        <Field label="Platform">
          <select name="platform" className={selectClass} defaultValue="google_ads">
            <option value="google_ads">Google Ads</option>
            <option value="meta">Meta</option>
            <option value="linkedin">LinkedIn</option>
            <option value="microsoft">Microsoft</option>
            <option value="other">Other</option>
          </select>
        </Field>
        <Field label="For">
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
          {pending ? "Adding…" : "Add account"}
        </button>
      </form>
      <Result state={state} okTitle="Account added" />
    </div>
  );
}

export function PlanCampaign({
  accounts,
  clients,
}: {
  accounts: { id: string; name: string }[];
  clients: { id: string; name: string }[];
}) {
  const [state, run, pending] = useActionState<ActionState, FormData>(saveAdCampaignAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="grid gap-3 sm:grid-cols-2">
        <Field label="Name">
          <input name="name" className={inputClass} required placeholder="Website design — Birmingham" />
        </Field>
        <Field label="Account">
          <select name="accountId" className={selectClass} required>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Objective">
          <select name="objective" className={selectClass} defaultValue="leads">
            <option value="awareness">Awareness</option>
            <option value="traffic">Traffic</option>
            <option value="leads">Leads</option>
            <option value="sales">Sales</option>
            <option value="retargeting">Retargeting</option>
          </select>
        </Field>
        <Field label="For">
          <select name="clientId" className={selectClass} defaultValue="">
            <option value="">Us</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Budget for the run (£)">
          <input name="budget" type="number" min={0} step="0.01" className={inputClass} required />
        </Field>
        <Field label="Daily budget (£)" hint="Optional.">
          <input name="dailyBudget" type="number" min={0} step="0.01" className={inputClass} />
        </Field>
        <Field label="Starts">
          <input name="startsOn" type="date" className={inputClass} required />
        </Field>
        <Field label="Ends" hint="Without one, no projection can be made.">
          <input name="endsOn" type="date" className={inputClass} />
        </Field>
        <Field label="Conversions wanted" hint="Written down before it runs.">
          <input name="targetConversions" type="number" min={0} step={1} className={inputClass} />
        </Field>
        <Field label="Most you will pay per conversion (£)">
          <input name="maxCostPerConversion" type="number" min={0} step="0.01" className={inputClass} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Audience">
            <input name="audience" className={inputClass} placeholder="Owner-managed businesses within 20 miles of Birmingham" />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <button type="submit" disabled={pending || !accounts.length} className={buttonClass("primary")}>
            {pending ? "Saving…" : "Plan campaign"}
          </button>
        </div>
      </form>
      <Result state={state} okTitle="Campaign planned" />
    </div>
  );
}

export function AddCreative({ campaignId }: { campaignId: string }) {
  const [state, run, pending] = useActionState<ActionState, FormData>(saveCreativeAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="flex flex-col gap-3">
        <input type="hidden" name="campaignId" value={campaignId} />
        <div className="grid gap-3 sm:grid-cols-[auto_1fr]">
          <Field label="Label">
            <input name="label" className={`${inputClass} w-24`} required placeholder="A" />
          </Field>
          <Field label="Headline">
            <input name="headline" className={inputClass} placeholder="Websites that are built to be maintained" />
          </Field>
        </div>
        <Field label="Body">
          <textarea name="body" rows={2} className={inputClass} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <Field label="Call to action">
            <input name="callToAction" className={inputClass} placeholder="Get a timeline" />
          </Field>
          <button type="submit" disabled={pending} className={buttonClass("primary")}>
            {pending ? "Checking…" : "Add variant"}
          </button>
        </div>
      </form>
      <p className="text-[11.5px] leading-relaxed text-faint">
        The copy is checked against your claims library, the same as a cold email. An advert is the most public
        thing you write.
      </p>
      <Result state={state} okTitle="Variant" />
    </div>
  );
}

export function RecordSpend({ campaignId }: { campaignId: string }) {
  const [state, run, pending] = useActionState<ActionState, FormData>(recordSpendAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="grid gap-3 sm:grid-cols-[1.1fr_1fr_1fr_1fr_1fr_auto] sm:items-end">
        <input type="hidden" name="campaignId" value={campaignId} />
        <Field label="Day">
          <input name="day" type="date" className={inputClass} required />
        </Field>
        <Field label="Spend (£)">
          <input name="spend" type="number" min={0} step="0.01" className={inputClass} required />
        </Field>
        <Field label="Impressions">
          <input name="impressions" type="number" min={0} step={1} className={inputClass} />
        </Field>
        <Field label="Clicks">
          <input name="clicks" type="number" min={0} step={1} className={inputClass} />
        </Field>
        <Field label="Conversions">
          <input name="conversions" type="number" min={0} step={1} className={inputClass} />
        </Field>
        <button type="submit" disabled={pending} className={buttonClass()}>
          {pending ? "Saving…" : "Record"}
        </button>
      </form>
      <Result state={state} okTitle="Recorded" />
    </div>
  );
}

export function RecordCreativeResult({
  campaignId,
  creatives,
}: {
  campaignId: string;
  creatives: { id: string; label: string }[];
}) {
  const [state, run, pending] = useActionState<ActionState, FormData>(recordCreativeResultAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_1fr_1fr_1fr_auto] sm:items-end">
        <input type="hidden" name="campaignId" value={campaignId} />
        <Field label="Variant">
          <select name="creativeId" className={selectClass} required>
            {creatives.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="From">
          <input name="measuredFrom" type="date" className={inputClass} required />
        </Field>
        <Field label="To">
          <input name="measuredTo" type="date" className={inputClass} required />
        </Field>
        <Field label="Impressions">
          <input name="impressions" type="number" min={0} step={1} className={inputClass} />
        </Field>
        <Field label="Clicks">
          <input name="clicks" type="number" min={0} step={1} className={inputClass} />
        </Field>
        <Field label="Conversions">
          <input name="conversions" type="number" min={0} step={1} className={inputClass} />
        </Field>
        <button type="submit" disabled={pending} className={buttonClass()}>
          {pending ? "Saving…" : "Record"}
        </button>
      </form>
      <Result state={state} okTitle="Recorded" />
    </div>
  );
}

export function LinkConversion({
  campaignId,
  deals,
}: {
  campaignId: string;
  deals: { id: string; name: string }[];
}) {
  const [state, run, pending] = useActionState<ActionState, FormData>(linkConversionAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="grid gap-3 sm:grid-cols-[1.4fr_1.2fr_1.4fr_auto] sm:items-end">
        <input type="hidden" name="campaignId" value={campaignId} />
        <Field label="Deal">
          <select name="dealId" className={selectClass} required>
            {deals.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="How you know">
          <select name="basis" className={selectClass} defaultValue="told_us">
            <option value="told_us">They told us</option>
            <option value="form_reference">A reference on the form</option>
            <option value="manual_match">Matched by hand</option>
          </select>
        </Field>
        <Field label="Note">
          <input name="note" className={inputClass} placeholder="Said they clicked the Birmingham ad" />
        </Field>
        <button type="submit" disabled={pending || !deals.length} className={buttonClass()}>
          {pending ? "Linking…" : "Link"}
        </button>
      </form>
      <Result state={state} okTitle="Linked" />
    </div>
  );
}
