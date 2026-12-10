"use client";

import { useActionState } from "react";
import { refreshVoiceAction, type ActionState } from "@/app/actions";
import { Notice, buttonClass } from "@/components/ui";

export function RefreshVoice({ sampleCount }: { sampleCount: number }) {
  const [state, run, pending] = useActionState<ActionState, FormData>(refreshVoiceAction, {});

  return (
    <div className="flex flex-col gap-2">
      <form action={run}>
        <button type="submit" disabled={pending || sampleCount === 0} className={buttonClass("primary")}>
          {pending ? "Measuring…" : sampleCount === 0 ? "Add a sample first" : "Analyse my writing"}
        </button>
      </form>
      {state.message ? <Notice tone="positive" title="Voice profile updated">{state.message}</Notice> : null}
      {state.error ? <Notice tone="critical" title="Could not analyse">{state.error}</Notice> : null}
    </div>
  );
}
