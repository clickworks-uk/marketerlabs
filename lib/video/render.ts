import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { run, tools } from "./ffmpeg";
import { probeFile } from "./probe";
import { parseLoudness } from "./analyse";
import { toAss, type CaptionStyle, type Cue } from "./captions";
import { scratchDir } from "./storage";

/**
 * The render.
 *
 * Three things happen to the source clip: captions are burned in using the
 * chosen style, uploaded sound effects are mixed in at their placements, and
 * uploaded B-roll is cut in at its placements. Loudness is normalised to the
 * reference's measured figure where there is one.
 *
 * B-roll is padded rather than cropped when its shape differs from the
 * source. Cropping silently removes part of a picture somebody filmed, and
 * there is no way for this tool to know which part mattered.
 *
 * The full command is returned whatever happens, because a render nobody can
 * reproduce is one nobody should trust, and a failed render is useless
 * without it.
 */

export interface RenderPlan {
  sourcePath: string;
  width: number;
  height: number;
  frameRate?: number;
  cues: Cue[];
  captionStyle: CaptionStyle;
  targetLufs?: number;
  soundEffects: { path: string; atMs: number; gain: number }[];
  bRoll: { path: string; atMs: number; durationMs?: number }[];
}

export interface RenderOutcome {
  ok: boolean;
  outputPath?: string;
  command: string;
  log: string;
  failureReason?: string;
  elapsedMs: number;
  durationSeconds?: number;
  lufs?: number;
}

const V = ["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-crf", "20"];
const A = ["-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2"];

function quote(args: string[]): string {
  return args.map((a) => (/[\s"'|;&$]/.test(a) ? `'${a.replace(/'/g, "'\\''")}'` : a)).join(" ");
}

/**
 * Renders one project.
 *
 * Written as a sequence of ffmpeg invocations rather than one enormous filter
 * graph. It is slower, and it means a failure points at a step instead of at
 * a wall of filter syntax.
 */
export async function render(plan: RenderPlan): Promise<RenderOutcome> {
  const started = Date.now();
  const tool = await tools();
  if (!tool.available || !tool.ffmpegPath) {
    return {
      ok: false,
      command: "",
      log: "",
      failureReason: tool.reason ?? "ffmpeg is not available here.",
      elapsedMs: Date.now() - started,
    };
  }

  const ffmpeg = tool.ffmpegPath;
  const dir = await scratchDir();
  const commands: string[] = [];
  let log = "";

  const step = async (args: string[], label: string): Promise<boolean> => {
    commands.push(`# ${label}\nffmpeg ${quote(args)}`);
    const result = await run(ffmpeg, args, 600_000);
    log += `\n--- ${label} ---\n${result.stderr.split("\n").slice(-25).join("\n")}`;
    if (result.timedOut) {
      log += "\n(timed out after 10 minutes)";
      return false;
    }
    return result.code === 0;
  };

  /* 1. Captions and sound effects onto the source. */
  const stage1 = join(dir, "stage1.mp4");
  const filters: string[] = [];
  const inputs: string[] = ["-i", plan.sourcePath];
  let videoLabel = "0:v";

  if (plan.cues.length) {
    const assPath = join(dir, "captions.ass");
    await writeFile(assPath, toAss(plan.cues, plan.captionStyle, plan.width, plan.height), "utf8");
    /* The path is escaped for the filter parser, which treats : and \ specially. */
    const escaped = assPath.replace(/\\/g, "/").replace(/:/g, "\\:");
    filters.push(`[0:v]subtitles='${escaped}'[vcap]`);
    videoLabel = "vcap";
  }

  let audioLabel = "0:a";
  if (plan.soundEffects.length) {
    const mixInputs: string[] = ["[0:a]"];
    plan.soundEffects.forEach((sfx, i) => {
      inputs.push("-i", sfx.path);
      const index = i + 1;
      filters.push(
        `[${index}:a]adelay=${Math.max(0, sfx.atMs)}|${Math.max(0, sfx.atMs)},volume=${sfx.gain.toFixed(2)}[s${index}]`,
      );
      mixInputs.push(`[s${index}]`);
    });
    filters.push(
      `${mixInputs.join("")}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=0:normalize=0[amixed]`,
    );
    audioLabel = "amixed";
  }

  if (plan.targetLufs !== undefined) {
    filters.push(`[${audioLabel}]loudnorm=I=${plan.targetLufs}:TP=-1.5:LRA=11[anorm]`);
    audioLabel = "anorm";
  }

  const stage1Args = [
    "-hide_banner",
    "-y",
    ...inputs,
    ...(filters.length ? ["-filter_complex", filters.join(";")] : []),
    "-map",
    filters.length && videoLabel !== "0:v" ? `[${videoLabel}]` : "0:v",
    "-map",
    audioLabel === "0:a" ? "0:a?" : `[${audioLabel}]`,
    ...V,
    ...A,
    stage1,
  ];

  if (!(await step(stage1Args, "Burn captions and mix sound effects"))) {
    return {
      ok: false,
      command: commands.join("\n\n"),
      log,
      failureReason: "The caption and sound pass failed. The command and the last of the log are above.",
      elapsedMs: Date.now() - started,
    };
  }

  /* 2. B-roll, cut in at its placements. */
  let current = stage1;
  if (plan.bRoll.length) {
    const ordered = [...plan.bRoll].sort((a, b) => a.atMs - b.atMs);
    const parts: string[] = [];
    let cursor = 0;

    for (const [i, clip] of ordered.entries()) {
      const at = Math.max(0, clip.atMs) / 1000;
      if (at > cursor) {
        const head = join(dir, `head${i}.mp4`);
        if (
          !(await step(
            ["-hide_banner", "-y", "-i", current, "-ss", String(cursor), "-to", String(at), ...V, ...A, head],
            `Source from ${cursor.toFixed(2)}s to ${at.toFixed(2)}s`,
          ))
        ) {
          return {
            ok: false,
            command: commands.join("\n\n"),
            log,
            failureReason: "Splitting the source for B-roll failed.",
            elapsedMs: Date.now() - started,
          };
        }
        parts.push(head);
        cursor = at;
      }

      const insert = join(dir, `broll${i}.mp4`);
      /*
       * Every input is declared before any output option. ffmpeg assigns an
       * option to whichever file follows it, so a -vf sitting between two
       * -i arguments is read as an input option on the second one and the
       * command fails outright.
       */
      const insertArgs = [
        "-hide_banner",
        "-y",
        "-i",
        clip.path,
        /* B-roll may be silent; a null source keeps the concat audio-consistent. */
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=48000:cl=stereo",
        ...(clip.durationMs ? ["-t", String(clip.durationMs / 1000)] : []),
        /*
         * Padded, never cropped. Cropping would silently remove part of a
         * picture somebody filmed, and nothing here knows which part mattered.
         */
        "-vf",
        `scale=${plan.width}:${plan.height}:force_original_aspect_ratio=decrease,pad=${plan.width}:${plan.height}:(ow-iw)/2:(oh-ih)/2:color=black,fps=${plan.frameRate ?? 30},setsar=1`,
        "-shortest",
        "-map",
        "0:v",
        "-map",
        "1:a",
        ...V,
        ...A,
        insert,
      ];
      if (!(await step(insertArgs, `Conform B-roll ${i + 1} to ${plan.width}x${plan.height}`))) {
        return {
          ok: false,
          command: commands.join("\n\n"),
          log,
          failureReason: `B-roll ${i + 1} could not be conformed to the source's size.`,
          elapsedMs: Date.now() - started,
        };
      }
      parts.push(insert);
    }

    const tail = join(dir, "tail.mp4");
    if (
      await step(
        ["-hide_banner", "-y", "-i", current, "-ss", String(cursor), ...V, ...A, tail],
        `Source from ${cursor.toFixed(2)}s to the end`,
      )
    ) {
      parts.push(tail);
    }

    const listPath = join(dir, "concat.txt");
    await writeFile(listPath, parts.map((p) => `file '${p}'`).join("\n"), "utf8");
    const joined = join(dir, "joined.mp4");
    if (
      !(await step(
        ["-hide_banner", "-y", "-f", "concat", "-safe", "0", "-i", listPath, ...V, ...A, joined],
        "Join the source and the B-roll",
      ))
    ) {
      return {
        ok: false,
        command: commands.join("\n\n"),
        log,
        failureReason: "Joining the B-roll to the source failed.",
        elapsedMs: Date.now() - started,
      };
    }
    current = joined;
  }

  /* 3. Finish for the web. */
  const output = join(dir, "render.mp4");
  if (
    !(await step(
      ["-hide_banner", "-y", "-i", current, ...V, ...A, "-movflags", "+faststart", output],
      "Finish for the web",
    ))
  ) {
    return {
      ok: false,
      command: commands.join("\n\n"),
      log,
      failureReason: "The final pass failed.",
      elapsedMs: Date.now() - started,
    };
  }

  /* Measured from the finished file, never predicted from the plan. */
  const probe = await probeFile(output);
  let lufs: number | undefined;
  const loud = await run(
    ffmpeg,
    ["-nostats", "-i", output, "-filter:a", "ebur128=framelog=quiet", "-f", "null", "-"],
    180_000,
  );
  if (!loud.timedOut) lufs = parseLoudness(loud.stderr).lufs;

  return {
    ok: true,
    outputPath: output,
    command: commands.join("\n\n"),
    log,
    elapsedMs: Date.now() - started,
    durationSeconds: probe.durationSeconds,
    lufs,
  };
}
