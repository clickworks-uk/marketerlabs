import { run, tools } from "./ffmpeg";
import { aspectRatioOf, probeFile, type Probe } from "./probe";

/**
 * What a reference video can and cannot tell you.
 *
 * This is the honest core of the department. Four things are genuinely
 * measurable from a file: its shape, its frame rate, how often it cuts, and
 * how loud it is. Each is measured by a named method and recorded with it.
 *
 * Everything else people mean by "make it like this one" is not in the file
 * in any form a tool can extract. Burned-in captions cannot be read back into
 * a font and a colour without optical character recognition, and even then
 * not reliably. The music is mixed into the audio. The reason a cut lands
 * where it does is in the editor's head. Those are listed in `notCopied` and
 * travel with the style, so nobody has to remember the caveat.
 */

export interface Measurement {
  what: string;
  value: string;
  method: string;
}

export interface ReferenceAnalysis {
  ok: boolean;
  error?: string;
  probe: Probe;
  aspectRatio?: string;
  cutCount?: number;
  averageShotSeconds?: number;
  integratedLufs?: number;
  loudnessRange?: number;
  measurements: Measurement[];
  notCopied: { what: string; why: string }[];
}

/**
 * The fixed list of things a reference does not give you.
 *
 * Deliberately not conditional on what the analysis found. These are true of
 * every reference video, and the moment they become conditional somebody will
 * see a style with an empty caveat list and assume everything was copied.
 */
export const NOT_COPIED: { what: string; why: string }[] = [
  {
    what: "The caption font, colour and position",
    why: "Captions in a finished video are pixels. Reading them back into a typeface and a colour would need character recognition and would still be a guess, so caption styling is chosen here rather than measured. The defaults are a common social style, not an inference from your reference.",
  },
  {
    what: "The music and the sound design",
    why: "They are mixed into one audio track and cannot be separated out. Only the overall loudness is measured, and any sound effects in your edit are the ones you upload.",
  },
  {
    what: "Which moments to cut on",
    why: "The pace of the reference is measured and reported, but where a cut belongs in your footage depends on what is happening in your footage. The average shot length is a target to aim at, not a set of timestamps.",
  },
  {
    what: "The footage, the framing and the grade",
    why: "Nothing visual is copied from the reference. Your video stays your video.",
  },
  {
    what: "The script",
    why: "There is no transcription here, so the reference's words are not read. Captions come from subtitles you upload or a script you type.",
  },
];

/** Parses the integrated loudness block ffmpeg prints at the end of ebur128. */
export function parseLoudness(stderr: string): { lufs?: number; range?: number } {
  const lufs = stderr.match(/Integrated loudness:[\s\S]*?I:\s*(-?[\d.]+)\s*LUFS/);
  const range = stderr.match(/Loudness range:[\s\S]*?LRA:\s*(-?[\d.]+)\s*LU/);
  return {
    lufs: lufs ? Number(lufs[1]) : undefined,
    range: range ? Number(range[1]) : undefined,
  };
}

/** Counts the scene changes ffmpeg's scdet filter reported. */
export function countCuts(stderr: string): number {
  return (stderr.match(/lavfi\.scd\.score/g) ?? []).length;
}

/**
 * Measures a reference.
 *
 * A failure in one measurement does not fail the whole analysis: a silent
 * video still has a usable shape and cadence, and reporting nothing because
 * loudness was unavailable would throw away what was learned.
 */
export async function analyseReference(path: string): Promise<ReferenceAnalysis> {
  const tool = await tools();
  const probe = await probeFile(path);

  if (!tool.available || !tool.ffmpegPath) {
    return {
      ok: false,
      error: tool.reason,
      probe,
      measurements: [],
      notCopied: NOT_COPIED,
    };
  }
  if (!probe.ok) {
    return {
      ok: false,
      error: probe.error ?? "The reference could not be read.",
      probe,
      measurements: [],
      notCopied: NOT_COPIED,
    };
  }

  const measurements: Measurement[] = [];
  const aspectRatio = aspectRatioOf(probe.width, probe.height);

  if (probe.width && probe.height) {
    measurements.push({
      what: "Frame size",
      value: `${probe.width} × ${probe.height}${aspectRatio ? ` (${aspectRatio})` : ""}`,
      method: "ffprobe, from the video stream header",
    });
  }
  if (probe.frameRate) {
    measurements.push({
      what: "Frame rate",
      value: `${probe.frameRate} fps`,
      method: "ffprobe, from the video stream header",
    });
  }
  if (probe.durationSeconds) {
    measurements.push({
      what: "Duration",
      value: `${probe.durationSeconds.toFixed(2)} seconds`,
      method: "ffprobe, from the container",
    });
  }

  /* Cut rhythm, by scene-change detection over the whole file. */
  let cutCount: number | undefined;
  let averageShotSeconds: number | undefined;
  const scenes = await run(
    tool.ffmpegPath,
    ["-v", "info", "-i", path, "-filter:v", "scdet=threshold=10", "-f", "null", "-"],
    180_000,
  );
  if (!scenes.timedOut && scenes.code === 0) {
    cutCount = countCuts(scenes.stderr);
    if (probe.durationSeconds && probe.durationSeconds > 0) {
      averageShotSeconds = Math.round((probe.durationSeconds / (cutCount + 1)) * 100) / 100;
      measurements.push({
        what: "Cut rhythm",
        value: `${cutCount} ${cutCount === 1 ? "cut" : "cuts"}, about one shot every ${averageShotSeconds.toFixed(2)} seconds`,
        method: "ffmpeg scdet, scene-change detection at threshold 10, over the whole file",
      });
    }
  }

  /* Loudness, only where there is audio to measure. */
  let integratedLufs: number | undefined;
  let loudnessRange: number | undefined;
  if (probe.hasAudio === "yes") {
    const loud = await run(
      tool.ffmpegPath,
      ["-nostats", "-i", path, "-filter:a", "ebur128=framelog=quiet", "-f", "null", "-"],
      180_000,
    );
    if (!loud.timedOut) {
      const parsed = parseLoudness(loud.stderr);
      integratedLufs = parsed.lufs;
      loudnessRange = parsed.range;
      if (integratedLufs !== undefined) {
        measurements.push({
          what: "Loudness",
          value: `${integratedLufs} LUFS integrated${loudnessRange !== undefined ? `, ${loudnessRange} LU range` : ""}`,
          method: "ffmpeg ebur128, the EBU R128 broadcast standard",
        });
      }
    }
  } else {
    measurements.push({
      what: "Loudness",
      value: "Not measured",
      method: "The reference has no audio track, so there is no loudness to match.",
    });
  }

  return {
    ok: true,
    probe,
    aspectRatio,
    cutCount,
    averageShotSeconds,
    integratedLufs,
    loudnessRange,
    measurements,
    notCopied: NOT_COPIED,
  };
}

/**
 * How a source clip compares to the style it is being edited towards.
 *
 * Reported as differences rather than as instructions, because what to do
 * about a mismatch depends on the footage.
 */
export function compareToStyle(
  source: Probe,
  style: { aspectRatio?: string | null; averageShotSeconds?: number | null; integratedLufs?: number | null },
): { what: string; detail: string; matches: boolean }[] {
  const out: { what: string; detail: string; matches: boolean }[] = [];

  const sourceAspect = aspectRatioOf(source.width, source.height);
  if (style.aspectRatio && sourceAspect) {
    const matches = sourceAspect === style.aspectRatio;
    out.push({
      what: "Shape",
      detail: matches
        ? `Both are ${sourceAspect}.`
        : `Your clip is ${sourceAspect} and the reference is ${style.aspectRatio}. The render pads rather than crops, so nothing is cut off.`,
      matches,
    });
  }

  if (style.integratedLufs !== null && style.integratedLufs !== undefined) {
    out.push({
      what: "Loudness",
      detail:
        source.hasAudio === "yes"
          ? `The render normalises to ${style.integratedLufs} LUFS, matching the reference.`
          : "Your clip has no audio track, so there is nothing to normalise.",
      matches: source.hasAudio === "yes",
    });
  }

  if (style.averageShotSeconds) {
    out.push({
      what: "Pace",
      detail: `The reference cuts about every ${style.averageShotSeconds.toFixed(2)} seconds. That is reported for you to edit towards; this tool does not cut your footage for you.`,
      matches: true,
    });
  }

  return out;
}
