import { run, tools } from "./ffmpeg";

/**
 * Reading a media file's actual properties.
 *
 * Every field is optional and `error` is set when the file could not be read.
 * A file that failed to probe is not a file of zero duration, and the
 * difference has to survive all the way to the screen.
 */

export interface Probe {
  ok: boolean;
  error?: string;
  durationSeconds?: number;
  width?: number;
  height?: number;
  frameRate?: number;
  videoCodec?: string;
  audioCodec?: string;
  hasAudio: "yes" | "no" | "unknown";
  bytes?: number;
}

function parseFrameRate(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const [num, den] = value.split("/").map(Number);
  if (!Number.isFinite(num)) return undefined;
  if (den === undefined || !Number.isFinite(den) || den === 0) return num;
  return Math.round((num / den) * 1000) / 1000;
}

export async function probeFile(path: string): Promise<Probe> {
  const tool = await tools();
  if (!tool.ffprobePath) {
    return { ok: false, hasAudio: "unknown", error: tool.reason ?? "ffprobe is not available here." };
  }

  const result = await run(
    tool.ffprobePath,
    ["-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", path],
    30_000,
  );

  if (result.timedOut) return { ok: false, hasAudio: "unknown", error: "ffprobe did not finish within 30 seconds." };
  if (result.code !== 0 || !result.stdout.trim()) {
    return {
      ok: false,
      hasAudio: "unknown",
      error: `ffprobe could not read this file${result.stderr.trim() ? `: ${result.stderr.trim().split("\n").slice(-1)[0]}` : "."}`,
    };
  }

  let parsed: {
    format?: { duration?: string; size?: string };
    streams?: { codec_type?: string; codec_name?: string; width?: number; height?: number; r_frame_rate?: string }[];
  };
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    return { ok: false, hasAudio: "unknown", error: "ffprobe returned something that is not readable as JSON." };
  }

  const streams = parsed.streams ?? [];
  const video = streams.find((s) => s.codec_type === "video");
  const audio = streams.find((s) => s.codec_type === "audio");
  const duration = parsed.format?.duration ? Number(parsed.format.duration) : undefined;

  if (!video && !audio) {
    return { ok: false, hasAudio: "no", error: "This file has no video or audio stream in it." };
  }

  return {
    ok: true,
    durationSeconds: Number.isFinite(duration) ? Math.round((duration as number) * 1000) / 1000 : undefined,
    width: video?.width,
    height: video?.height,
    frameRate: parseFrameRate(video?.r_frame_rate),
    videoCodec: video?.codec_name,
    audioCodec: audio?.codec_name,
    hasAudio: audio ? "yes" : "no",
    bytes: parsed.format?.size ? Number(parsed.format.size) : undefined,
  };
}

/** The greatest common divisor, for reducing a frame size to an aspect ratio. */
function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

export function aspectRatioOf(width?: number, height?: number): string | undefined {
  if (!width || !height) return undefined;
  const divisor = gcd(width, height);
  return `${width / divisor}:${height / divisor}`;
}
