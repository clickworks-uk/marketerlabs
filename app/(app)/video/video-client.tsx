"use client";

import { useActionState } from "react";
import {
  addPlacementAction,
  analyseReferenceAction,
  createVideoProjectAction,
  renderProjectAction,
  setCaptionsAction,
  uploadAssetAction,
  type ActionState,
} from "@/app/actions";
import { Field, Notice, buttonClass, inputClass, selectClass } from "@/components/ui";

function Result({ state, okTitle = "Done" }: { state: ActionState; okTitle?: string }) {
  if (state.error) return <Notice tone="critical" title="Not done">{state.error}</Notice>;
  if (state.message) return <Notice tone="positive" title={okTitle}>{state.message}</Notice>;
  return null;
}

export function Upload({
  kind,
  label,
  accept,
  hint,
}: {
  kind: "source" | "b_roll" | "sound_effect" | "reference";
  label: string;
  accept: string;
  hint: string;
}) {
  const [state, run, pending] = useActionState<ActionState, FormData>(uploadAssetAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="kind" value={kind} />
        <Field label={label} hint={hint}>
          <input
            type="file"
            name="file"
            accept={accept}
            required
            className="block w-full text-[12.5px] file:mr-3 file:rounded-card file:border file:border-line file:bg-raised file:px-2.5 file:py-1 file:text-[12px] file:font-medium hover:file:bg-inset"
          />
        </Field>
        <button type="submit" disabled={pending} className={buttonClass("primary")}>
          {pending ? "Uploading and reading…" : "Upload"}
        </button>
      </form>
      <Result state={state} okTitle="Uploaded" />
    </div>
  );
}

export function AnalyseReference({ references }: { references: { id: string; filename: string }[] }) {
  const [state, run, pending] = useActionState<ActionState, FormData>(analyseReferenceAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="grid gap-3 sm:grid-cols-[1.4fr_1.4fr_auto] sm:items-end">
        <Field label="Reference clip">
          <select name="assetId" className={selectClass} required>
            {references.map((r) => (
              <option key={r.id} value={r.id}>
                {r.filename}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Call this style">
          <input name="name" className={inputClass} required placeholder="Fast social cuts" />
        </Field>
        <button type="submit" disabled={pending || !references.length} className={buttonClass("primary")}>
          {pending ? "Measuring…" : "Measure it"}
        </button>
      </form>
      <p className="text-[11.5px] leading-relaxed text-faint">
        Measures the shape, frame rate, cut rhythm and loudness. It does not read the captions, the music or the
        edit: what a reference cannot give you is listed on the style itself.
      </p>
      <Result state={state} okTitle="Style saved" />
    </div>
  );
}

export function NewProject({
  sources,
  styles,
}: {
  sources: { id: string; filename: string }[];
  styles: { id: string; name: string }[];
}) {
  const [state, run, pending] = useActionState<ActionState, FormData>(createVideoProjectAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="grid gap-3 sm:grid-cols-[1.4fr_1.4fr_1.2fr_auto] sm:items-end">
        <Field label="Name">
          <input name="name" className={inputClass} required placeholder="Launch clip, cut one" />
        </Field>
        <Field label="Your footage">
          <select name="sourceAssetId" className={selectClass} required>
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.filename}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Style">
          <select name="styleId" className={selectClass} defaultValue="">
            <option value="">None</option>
            {styles.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" disabled={pending || !sources.length} className={buttonClass("primary")}>
          {pending ? "Creating…" : "Create edit"}
        </button>
      </form>
      <Result state={state} okTitle="Edit created" />
    </div>
  );
}

export function SetCaptions({ projectId }: { projectId: string }) {
  const [state, run, pending] = useActionState<ActionState, FormData>(setCaptionsAction, {});
  return (
    <div className="flex flex-col gap-3">
      <form action={run} className="flex flex-col gap-3">
        <input type="hidden" name="projectId" value={projectId} />
        <Field label="Subtitles you already have" hint="SubRip (.srt) or WebVTT (.vtt). Their own timings are kept.">
          <input
            type="file"
            name="subtitles"
            accept=".srt,.vtt,text/plain"
            className="block w-full text-[12.5px] file:mr-3 file:rounded-card file:border file:border-line file:bg-raised file:px-2.5 file:py-1 file:text-[12px] file:font-medium hover:file:bg-inset"
          />
        </Field>
        <p className="text-[11.5px] text-faint">or</p>
        <Field
          label="Type the script"
          hint="Spread evenly across the clip. That is not transcription, so every cue is marked as estimated for you to check."
        >
          <textarea name="script" rows={4} className={inputClass} />
        </Field>
        <div>
          <button type="submit" disabled={pending} className={buttonClass("primary")}>
            {pending ? "Setting…" : "Set captions"}
          </button>
        </div>
      </form>
      <Result state={state} okTitle="Captions" />
    </div>
  );
}

export function AddPlacement({
  projectId,
  bRoll,
  soundEffects,
}: {
  projectId: string;
  bRoll: { id: string; filename: string; durationSeconds: number | null }[];
  soundEffects: { id: string; filename: string }[];
}) {
  const [state, run, pending] = useActionState<ActionState, FormData>(addPlacementAction, {});
  const nothing = !bRoll.length && !soundEffects.length;
  return (
    <div className="flex flex-col gap-2">
      <form action={run} className="grid gap-3 sm:grid-cols-[1fr_1.6fr_1fr_1fr_auto] sm:items-end">
        <input type="hidden" name="projectId" value={projectId} />
        <Field label="What">
          <select name="kind" className={selectClass} defaultValue={bRoll.length ? "b_roll" : "sound_effect"}>
            {bRoll.length ? <option value="b_roll">B-roll</option> : null}
            {soundEffects.length ? <option value="sound_effect">Sound effect</option> : null}
          </select>
        </Field>
        <Field label="Which">
          <select name="assetId" className={selectClass} required>
            {bRoll.map((a) => (
              <option key={a.id} value={a.id}>
                B-roll — {a.filename}
                {a.durationSeconds ? ` (${a.durationSeconds.toFixed(1)}s)` : ""}
              </option>
            ))}
            {soundEffects.map((a) => (
              <option key={a.id} value={a.id}>
                Sound — {a.filename}
              </option>
            ))}
          </select>
        </Field>
        <Field label="At (seconds)">
          <input name="atSeconds" type="number" min={0} step="0.1" defaultValue="0" className={inputClass} />
        </Field>
        <Field label="For (seconds)" hint="B-roll only. Blank uses all of it.">
          <input name="durationSeconds" type="number" min={0} step="0.1" className={inputClass} />
        </Field>
        <button type="submit" disabled={pending || nothing} className={buttonClass()}>
          {pending ? "Placing…" : "Place"}
        </button>
      </form>
      {nothing ? (
        <p className="text-[11.5px] text-faint">
          Upload B-roll or a sound effect in the library first. No sound effects ship with this product, because
          the ones worth having are licensed.
        </p>
      ) : null}
      <Result state={state} okTitle="Placed" />
    </div>
  );
}

export function RenderProject({
  projectId,
  blockedBy,
  estimateNote,
}: {
  projectId: string;
  blockedBy: string[];
  estimateNote: string;
}) {
  const [state, run, pending] = useActionState<ActionState, FormData>(renderProjectAction, {});
  return (
    <div className="flex flex-col gap-2">
      <form action={run}>
        <input type="hidden" name="projectId" value={projectId} />
        <button type="submit" disabled={pending || blockedBy.length > 0} className={buttonClass("primary")}>
          {pending ? "Rendering, this takes a while…" : blockedBy.length ? "Cannot render yet" : "Render"}
        </button>
      </form>
      <p className="text-[11.5px] leading-relaxed text-faint">{estimateNote}</p>
      {blockedBy.length ? (
        <Notice tone="caution" title="Not yet">
          <ul className="flex list-disc flex-col gap-1 pl-4">
            {blockedBy.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </Notice>
      ) : null}
      <Result state={state} okTitle="Rendered" />
    </div>
  );
}
