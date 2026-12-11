import { spawn } from "node:child_process";
import { access, constants } from "node:fs/promises";

/**
 * Finding and running ffmpeg.
 *
 * The binary may not be there. On a serverless host it usually is not, and a
 * product that renders nothing while showing a progress bar is worse than one
 * that says up front it cannot render here. So availability is a first-class
 * answer, not an exception thrown halfway through a job.
 */

export interface ToolAvailability {
  available: boolean;
  ffmpegPath?: string;
  ffprobePath?: string;
  version?: string;
  reason?: string;
}

let cached: ToolAvailability | undefined;

async function canExecute(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Runs a command, capturing output. Never throws for a non-zero exit. */
export function run(
  binary: string,
  args: string[],
  timeoutMs = 300_000,
): Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(binary, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);

    child.stdout.on("data", (d) => {
      /* Bounded: a long ffmpeg log must not become a memory problem. */
      if (stdout.length < 200_000) stdout += d.toString();
    });
    child.stderr.on("data", (d) => {
      if (stderr.length < 200_000) stderr += d.toString();
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ code: null, stdout, stderr: `${stderr}\n${error.message}`, timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
  });
}

/**
 * Where ffmpeg is, if anywhere.
 *
 * Checks an explicit path first, then the bundled binary a host might ship,
 * then the system one. Cached, because the answer does not change within a
 * process and the check costs a spawn.
 */
export async function tools(): Promise<ToolAvailability> {
  if (cached) return cached;

  const candidates: { ffmpeg: string; ffprobe: string }[] = [];
  if (process.env.FFMPEG_PATH) {
    candidates.push({
      ffmpeg: process.env.FFMPEG_PATH,
      ffprobe: process.env.FFPROBE_PATH ?? process.env.FFMPEG_PATH.replace(/ffmpeg$/, "ffprobe"),
    });
  }

  /*
   * Binaries shipped with the application, so rendering works on a host that
   * has no ffmpeg of its own. Resolved at runtime and inside a try, because
   * a missing optional dependency must degrade to "cannot render here"
   * rather than crash the page that merely lists uploads.
   */
  try {
    const [ffmpegMod, ffprobeMod] = await Promise.all([
      import("ffmpeg-static").catch(() => undefined),
      import("@ffprobe-installer/ffprobe").catch(() => undefined),
    ]);
    const bundledFfmpeg =
      (ffmpegMod as { default?: string } | undefined)?.default ?? (ffmpegMod as unknown as string | undefined);
    const bundledFfprobe = (ffprobeMod as { path?: string; default?: { path?: string } } | undefined)?.path
      ?? (ffprobeMod as { default?: { path?: string } } | undefined)?.default?.path;
    if (typeof bundledFfmpeg === "string") {
      candidates.push({
        ffmpeg: bundledFfmpeg,
        ffprobe: typeof bundledFfprobe === "string" ? bundledFfprobe : bundledFfmpeg.replace(/ffmpeg$/, "ffprobe"),
      });
    }
  } catch {
    /* No bundled binaries. The system ones below may still be there. */
  }

  candidates.push({ ffmpeg: "/usr/bin/ffmpeg", ffprobe: "/usr/bin/ffprobe" });
  candidates.push({ ffmpeg: "/usr/local/bin/ffmpeg", ffprobe: "/usr/local/bin/ffprobe" });

  for (const candidate of candidates) {
    if (!(await canExecute(candidate.ffmpeg))) continue;
    const probe = await run(candidate.ffmpeg, ["-version"], 10_000);
    if (probe.code !== 0) continue;
    cached = {
      available: true,
      ffmpegPath: candidate.ffmpeg,
      ffprobePath: (await canExecute(candidate.ffprobe)) ? candidate.ffprobe : undefined,
      version: probe.stdout.split("\n")[0]?.trim(),
    };
    return cached;
  }

  cached = {
    available: false,
    reason:
      "ffmpeg is not installed where this is running. Analysis and rendering both need it. " +
      "Everything else — uploading, styles, captions, placements — works without it, and a render will say this rather than appear to start.",
  };
  return cached;
}

/** For tests that change the environment between cases. */
export function forgetToolCache(): void {
  cached = undefined;
}
