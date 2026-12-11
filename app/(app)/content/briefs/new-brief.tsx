"use client";

import { useActionState } from "react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { saveBriefAction, type ActionState } from "@/app/actions";
import { Field, Notice, buttonClass, inputClass, selectClass } from "@/components/ui";

export function NewBrief({
  topics,
  formats,
  defaultTopicId,
  claimCount,
}: {
  topics: { id: string; name: string }[];
  formats: { value: string; label: string }[];
  defaultTopicId?: string;
  claimCount: number;
}) {
  const [state, run, pending] = useActionState<ActionState, FormData>(saveBriefAction, {});
  const router = useRouter();

  /*
   * A brief exists to be written, so go straight to the piece once it is
   * saved. Done in an effect because the action returns the new id rather
   * than redirecting, which keeps the error path on this page.
   */
  const pieceId = (state.data as { pieceId?: string } | undefined)?.pieceId;
  useEffect(() => {
    if (pieceId) router.push(`/content/pieces/${pieceId}`);
  }, [pieceId, router]);

  return (
    <div className="flex flex-col gap-3">
      <form action={run} className="flex flex-col gap-3">
        <Field label="Title">
          <input name="title" className={inputClass} required placeholder="How long a website actually takes" />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Topic">
            <select name="topicId" className={selectClass} defaultValue={defaultTopicId ?? ""}>
              <option value="">Not linked to a topic</option>
              {topics.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Format">
            <select name="format" className={selectClass} defaultValue="blog_post">
              {formats.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="The argument" hint="The specific point it makes, not the subject it covers.">
          <input name="angle" className={inputClass} placeholder="Most of the wait is not the build" />
        </Field>
        <Field label="Written for">
          <input name="audience" className={inputClass} placeholder="Owner-managed businesses, 5 to 50 staff" />
        </Field>
        <Field label="Key points" hint="One per line. These are what an outline is built from.">
          <textarea name="keyPoints" rows={4} className={inputClass} />
        </Field>
        <Field label="Questions it must answer" hint="One per line. Paste real ones from your inbox.">
          <textarea name="mustAnswer" rows={3} className={inputClass} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Terms to work in" hint="Comma separated.">
            <input name="keywords" className={inputClass} />
          </Field>
          <Field label="Length" hint="Words, roughly.">
            <input name="wordTarget" type="number" min={0} step={50} className={inputClass} placeholder="800" />
          </Field>
        </div>
        <Field label="Close with">
          <input name="callToAction" className={inputClass} placeholder="Get in touch for a timeline on your own project." />
        </Field>
        <div>
          <button type="submit" disabled={pending} className={buttonClass("primary")}>
            {pending ? "Saving…" : "Save brief and open the piece"}
          </button>
        </div>
        <p className="text-[11.5px] leading-relaxed text-faint">
          Saving records the {claimCount} substantiated {claimCount === 1 ? "claim" : "claims"} you hold today
          against this brief. That snapshot is what the writer is allowed to use, even if the library changes
          later.
        </p>
      </form>
      {state.error ? <Notice tone="critical" title="Not saved">{state.error}</Notice> : null}
      {state.message && !pieceId ? <Notice tone="positive" title="Saved">{state.message}</Notice> : null}
    </div>
  );
}
