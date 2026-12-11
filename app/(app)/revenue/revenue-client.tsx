"use client";

import { useActionState } from "react";
import {
  backfillStageHistoryAction,
  deriveForecastWeightsAction,
  saveLossReasonAction,
  saveRevenueTargetAction,
  setStageWeightAction,
  takeRevenueSnapshotAction,
  type ActionState,
} from "@/app/actions";
import { Field, Notice, buttonClass, inputClass, selectClass } from "@/components/ui";
import { PIPELINE_STAGES } from "@/lib/db/schema/sales";
import { humanise } from "@/lib/format";

function Result({ state }: { state: ActionState }) {
  if (state.error) return <Notice tone="critical" title="Not done">{state.error}</Notice>;
  if (state.message) return <Notice tone="positive" title="Done">{state.message}</Notice>;
  return null;
}

export function DeriveWeights({ closedDeals }: { closedDeals: number }) {
  const [state, run, pending] = useActionState<ActionState, FormData>(deriveForecastWeightsAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run}>
        <button type="submit" disabled={pending} className={buttonClass("primary")}>
          {pending ? "Reading your closed deals…" : "Derive weights from my history"}
        </button>
      </form>
      <p className="text-[11.5px] leading-relaxed text-faint">
        Reads the {closedDeals} closed {closedDeals === 1 ? "deal" : "deals"} you hold and works out, for each stage,
        what share of the deals that reached it went on to be won. Stages with too little history keep the platform
        default and are listed as skipped.
      </p>
      <Result state={state} />
    </div>
  );
}

export function SetWeight() {
  const [state, run, pending] = useActionState<ActionState, FormData>(setStageWeightAction, {});
  const open = PIPELINE_STAGES.filter((s) => s !== "won" && s !== "lost");
  return (
    <div className="flex flex-col gap-3">
      <form action={run} className="grid gap-3 sm:grid-cols-[auto_auto_1fr_auto] sm:items-end">
        <Field label="Stage">
          <select name="stage" className={selectClass} defaultValue="qualified">
            {open.map((s) => (
              <option key={s} value={s}>
                {humanise(s)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Weight %">
          <input name="probability" type="number" min={0} max={100} step={1} className={`${inputClass} w-24`} required />
        </Field>
        <Field label="Why this figure" hint="Kept with the weight, so whoever reads the forecast next knows where it came from.">
          <input name="note" className={inputClass} placeholder="Agreed with the board, Nov review" />
        </Field>
        <button type="submit" disabled={pending} className={buttonClass()}>
          {pending ? "Saving…" : "Set by hand"}
        </button>
      </form>
      <Result state={state} />
    </div>
  );
}

export function SaveTarget() {
  const [state, run, pending] = useActionState<ActionState, FormData>(saveRevenueTargetAction, {});
  return (
    <div className="flex flex-col gap-3">
      <form action={run} className="grid gap-3 sm:grid-cols-2">
        <Field label="Name">
          <input name="label" className={inputClass} placeholder="Q1 2027" required />
        </Field>
        <Field label="Amount (£)">
          <input name="amount" type="number" min={0} step={1000} className={inputClass} required />
        </Field>
        <Field label="Period starts">
          <input name="periodStart" type="date" className={inputClass} required />
        </Field>
        <Field label="Period ends">
          <input name="periodEnd" type="date" className={inputClass} required />
        </Field>
        <div className="sm:col-span-2">
          <button type="submit" disabled={pending} className={buttonClass("primary")}>
            {pending ? "Saving…" : "Save target"}
          </button>
        </div>
      </form>
      <Result state={state} />
    </div>
  );
}

export function BackfillHistory({ dealsWithoutHistory }: { dealsWithoutHistory: number }) {
  const [state, run, pending] = useActionState<ActionState, FormData>(backfillStageHistoryAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run}>
        <button type="submit" disabled={pending || dealsWithoutHistory === 0} className={buttonClass()}>
          {pending
            ? "Reconstructing…"
            : dealsWithoutHistory === 0
              ? "Every deal has history"
              : `Reconstruct history for ${dealsWithoutHistory} ${dealsWithoutHistory === 1 ? "deal" : "deals"}`}
        </button>
      </form>
      <p className="text-[11.5px] leading-relaxed text-faint">
        Infers an opening event from each deal&rsquo;s creation date. It is an inference, not an observation, so every
        event it writes is marked as reconstructed and every figure that uses one says so.
      </p>
      <Result state={state} />
    </div>
  );
}

export function TakeSnapshot() {
  const [state, run, pending] = useActionState<ActionState, FormData>(takeRevenueSnapshotAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="flex flex-wrap items-end gap-2">
        <Field label="Period covered">
          <select name="days" className={selectClass} defaultValue="30">
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
          </select>
        </Field>
        <button type="submit" disabled={pending} className={buttonClass()}>
          {pending ? "Taking…" : "Take snapshot"}
        </button>
      </form>
      <Result state={state} />
    </div>
  );
}

export function SaveLossReason() {
  const [state, run, pending] = useActionState<ActionState, FormData>(saveLossReasonAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
        <Field label="Reason">
          <input name="label" className={inputClass} placeholder="Budget pulled" required />
        </Field>
        <Field label="Could you have changed it?">
          <select name="isAddressable" className={selectClass} defaultValue="unknown">
            <option value="unknown">Not sure</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </select>
        </Field>
        <button type="submit" disabled={pending} className={buttonClass()}>
          {pending ? "Saving…" : "Add"}
        </button>
      </form>
      <Result state={state} />
    </div>
  );
}
