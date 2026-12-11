/**
 * Captions.
 *
 * There is no speech recognition in this product, so captions are not
 * generated from the audio. They come from subtitles the user already has, or
 * from a script they type, which is then spread across the clip. The second
 * case produces timings that are estimates, and every cue carries a flag
 * saying so, because a caption that drifts out of sync is the single most
 * obvious way an edit looks amateur and the user needs to know which cues to
 * check.
 */

export interface Cue {
  ordinal: number;
  startMs: number;
  endMs: number;
  text: string;
  timingIsEstimated: boolean;
}

export interface ParseResult {
  cues: Cue[];
  format: "srt" | "vtt" | "unknown";
  error?: string;
  /** Lines the parser could not make sense of, kept rather than dropped. */
  skipped: string[];
}

function toMs(stamp: string): number | undefined {
  /* 00:00:01,500 and 00:00:01.500 and 00:01.500 all appear in the wild. */
  const m = stamp.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/);
  if (!m) return undefined;
  const [, h, mm, ss, ms] = m;
  return (
    (h ? Number(h) * 3_600_000 : 0) +
    Number(mm) * 60_000 +
    Number(ss) * 1_000 +
    Number(ms.padEnd(3, "0"))
  );
}

/** Reads SubRip or WebVTT. Anything unparseable is reported, not discarded. */
export function parseSubtitles(content: string): ParseResult {
  const text = content.replace(/^﻿/, "").replace(/\r\n/g, "\n").trim();
  if (!text) return { cues: [], format: "unknown", error: "The file is empty.", skipped: [] };

  const format: "srt" | "vtt" | "unknown" = /^WEBVTT/i.test(text) ? "vtt" : /-->/.test(text) ? "srt" : "unknown";
  if (format === "unknown") {
    return {
      cues: [],
      format,
      error: "This does not look like a subtitle file. SubRip (.srt) and WebVTT (.vtt) are understood.",
      skipped: [],
    };
  }

  const cues: Cue[] = [];
  const skipped: string[] = [];
  const blocks = text.split(/\n{2,}/);

  for (const block of blocks) {
    const lines = block.split("\n").filter((l) => l.trim() && !/^WEBVTT/i.test(l));
    if (!lines.length) continue;
    const timingLine = lines.find((l) => l.includes("-->"));
    if (!timingLine) {
      skipped.push(lines.join(" ").slice(0, 80));
      continue;
    }
    const [rawStart, rawEnd] = timingLine.split("-->");
    const startMs = toMs(rawStart ?? "");
    /*
     * Trimmed before splitting: a leading space makes split's first element
     * the empty string, which parsed as no end time and silently dropped
     * every cue in the file.
     */
    const endMs = toMs((rawEnd ?? "").trim().split(/\s+/)[0] ?? "");
    if (startMs === undefined || endMs === undefined || endMs <= startMs) {
      skipped.push(timingLine.trim().slice(0, 80));
      continue;
    }
    const body = lines
      .slice(lines.indexOf(timingLine) + 1)
      .join(" ")
      .replace(/<[^>]+>/g, "")
      .trim();
    if (!body) {
      skipped.push(timingLine.trim().slice(0, 80));
      continue;
    }
    cues.push({ ordinal: cues.length + 1, startMs, endMs, text: body, timingIsEstimated: false });
  }

  return {
    cues,
    format,
    skipped,
    error: cues.length ? undefined : "No usable cues were found in this file.",
  };
}

export const DEFAULT_WORDS_PER_CUE = 4;

/**
 * Spreads a typed script evenly across a clip.
 *
 * Even spacing is a crude model of speech and the result will drift against
 * what is actually said. That is why every cue it produces is flagged as
 * estimated: the alternative — presenting these as if they were transcribed —
 * would have someone publish a video whose captions are a second out all the
 * way through.
 */
export function timeScript(
  script: string,
  durationSeconds: number,
  wordsPerCue = DEFAULT_WORDS_PER_CUE,
): { cues: Cue[]; error?: string; note: string } {
  const words = script.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return { cues: [], error: "There is no script to time.", note: "" };
  if (!(durationSeconds > 0)) {
    return {
      cues: [],
      error: "The clip's duration is not known, so a script cannot be spread across it. Upload a clip that can be read first.",
      note: "",
    };
  }

  const perCue = Math.max(1, Math.min(12, Math.round(wordsPerCue)));
  const groups: string[] = [];
  for (let i = 0; i < words.length; i += perCue) {
    groups.push(words.slice(i, i + perCue).join(" "));
  }

  const totalMs = Math.round(durationSeconds * 1000);
  const each = Math.floor(totalMs / groups.length);
  const cues: Cue[] = groups.map((text, i) => ({
    ordinal: i + 1,
    startMs: i * each,
    /* A small gap keeps consecutive cues from running into one another. */
    endMs: Math.min(totalMs, (i + 1) * each - 60),
    text,
    timingIsEstimated: true,
  }));

  return {
    cues,
    note:
      `${groups.length} cues spread evenly over ${durationSeconds.toFixed(1)} seconds, about ${(each / 1000).toFixed(2)}s each. ` +
      `This is even spacing, not transcription: it will drift against what is actually said, and every cue is marked as estimated so you know to check them.`,
  };
}

/* -------------------------------------------------------------------------- */
/*  ASS output                                                                */
/* -------------------------------------------------------------------------- */

export interface CaptionStyle {
  font: string;
  sizePx: number;
  colour: string;
  outline: string;
  position: "top" | "middle" | "bottom";
  allCaps: boolean;
}

/** #RRGGBB to the &HAABBGGRR that Advanced SubStation expects. */
export function toAssColour(hex: string, alpha = 0): string {
  const clean = hex.replace("#", "").padEnd(6, "0").slice(0, 6);
  const r = clean.slice(0, 2);
  const g = clean.slice(2, 4);
  const b = clean.slice(4, 6);
  return `&H${alpha.toString(16).padStart(2, "0").toUpperCase()}${b}${g}${r}`.toUpperCase();
}

function assTime(ms: number): string {
  const cs = Math.round(ms / 10);
  const h = Math.floor(cs / 360_000);
  const m = Math.floor((cs % 360_000) / 6_000);
  const s = Math.floor((cs % 6_000) / 100);
  const hundredths = cs % 100;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(hundredths).padStart(2, "0")}`;
}

/** Escapes the few characters that would otherwise be read as ASS markup. */
function assText(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}").replace(/\n/g, "\\N");
}

/** Builds a subtitle file ffmpeg can burn in with libass. */
export function toAss(cues: Cue[], style: CaptionStyle, width: number, height: number): string {
  const alignment = style.position === "top" ? 8 : style.position === "middle" ? 5 : 2;
  const margin = Math.round(height * 0.08);

  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    "WrapStyle: 2",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Caption,${style.font},${style.sizePx},${toAssColour(style.colour)},${toAssColour(style.outline)},${toAssColour("#000000", 0x90)},1,0,0,0,100,100,0,0,3,2,0,${alignment},${Math.round(width * 0.06)},${Math.round(width * 0.06)},${margin},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];

  const events = cues.map(
    (cue) =>
      `Dialogue: 0,${assTime(cue.startMs)},${assTime(cue.endMs)},Caption,,0,0,0,,${assText(
        style.allCaps ? cue.text.toUpperCase() : cue.text,
      )}`,
  );

  return [...header, ...events].join("\n");
}
