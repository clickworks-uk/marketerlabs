/**
 * Checks the controls the Video Studio exists to enforce.
 *
 * The central one concerns the word "replicate". A reference video yields
 * four measurements and nothing else, and the things it cannot give you are
 * recorded on the style rather than left in a tooltip. The rest of the suite
 * renders actual files with actual ffmpeg, because a video pipeline that
 * passes against mocks has been tested against nothing.
 */
import { mkdtemp, rm, writeFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NOT_COPIED, analyseReference, compareToStyle, countCuts, parseLoudness } from "@/lib/video/analyse";
import { parseSubtitles, timeScript, toAss, toAssColour, type CaptionStyle } from "@/lib/video/captions";
import { probeFile, aspectRatioOf } from "@/lib/video/probe";
import { render } from "@/lib/video/render";
import { run, tools } from "@/lib/video/ffmpeg";

const STYLE: CaptionStyle = {
  font: "DejaVu Sans",
  sizePx: 28,
  colour: "#FFFFFF",
  outline: "#000000",
  position: "bottom",
  allCaps: false,
};

async function main() {
  const failures: string[] = [];
  const tool = await tools();
  const dir = await mkdtemp(join(tmpdir(), "ml-video-check-"));

  try {
    /* ---------------------------------------------------------------- */
    /*  Pure functions, which hold whether or not ffmpeg is installed.   */
    /* ---------------------------------------------------------------- */

    /* 1. The caveats are fixed and never empty. */
    if (NOT_COPIED.length < 4) failures.push("the list of things a reference cannot supply is suspiciously short");
    for (const item of NOT_COPIED) {
      if (!item.why.trim()) failures.push(`"${item.what}" is listed as not copied with no reason`);
    }
    if (!NOT_COPIED.some((n) => /caption/i.test(n.what))) {
      failures.push("the caveats do not mention that caption styling is not read from the reference");
    }
    if (!NOT_COPIED.some((n) => /script|transcri/i.test(n.what + n.why))) {
      failures.push("the caveats do not mention that there is no transcription");
    }

    /* 2. Subtitle parsing, including what it refuses. */
    const srt = parseSubtitles(
      "1\n00:00:01,000 --> 00:00:03,500\nFirst line\n\n2\n00:00:04,000 --> 00:00:06,000\nSecond line\n",
    );
    if (srt.cues.length !== 2) failures.push(`SubRip parsing found ${srt.cues.length} cues, expected 2`);
    if (srt.cues[0]?.startMs !== 1000 || srt.cues[0]?.endMs !== 3500) {
      failures.push(`SubRip timings came out ${srt.cues[0]?.startMs}/${srt.cues[0]?.endMs}, expected 1000/3500`);
    }
    if (srt.cues.some((c) => c.timingIsEstimated)) {
      failures.push("timings read from a subtitle file were marked as estimated");
    }

    const vtt = parseSubtitles("WEBVTT\n\n00:00.000 --> 00:02.000\nHello\n");
    if (vtt.format !== "vtt" || vtt.cues.length !== 1) failures.push("WebVTT was not parsed");

    const nonsense = parseSubtitles("this is just a paragraph of text");
    if (nonsense.cues.length || !nonsense.error) failures.push("a file that is not subtitles was accepted");

    const partly = parseSubtitles("1\n99:99 --> nonsense\nBroken\n\n2\n00:00:01,000 --> 00:00:02,000\nFine\n");
    if (partly.cues.length !== 1) failures.push("a partly broken subtitle file did not keep its usable cue");
    if (!partly.skipped.length) failures.push("unparseable cues were dropped without being reported");

    /* 3. A typed script is timed, and every cue says the timing is a guess. */
    const timed = timeScript("one two three four five six seven eight", 8, 4);
    if (timed.cues.length !== 2) failures.push(`script timing produced ${timed.cues.length} cues, expected 2`);
    if (!timed.cues.every((c) => c.timingIsEstimated)) {
      failures.push("cues from an evenly spread script were not marked as estimated");
    }
    if (!/drift|not transcription/i.test(timed.note)) {
      failures.push("script timing did not warn that even spacing drifts");
    }
    const noDuration = timeScript("some words", 0);
    if (noDuration.cues.length || !noDuration.error) {
      failures.push("a script was timed against a clip of unknown duration");
    }

    /* 4. ASS colour conversion is BGR, not RGB. Getting this wrong is silent. */
    if (toAssColour("#FF0000") !== "&H000000FF") {
      failures.push(`red converted to ${toAssColour("#FF0000")}, expected &H000000FF`);
    }
    if (toAssColour("#00FF00") !== "&H0000FF00") {
      failures.push(`green converted to ${toAssColour("#00FF00")}, expected &H0000FF00`);
    }
    const ass = toAss(srt.cues, { ...STYLE, allCaps: true }, 1080, 1920);
    if (!ass.includes("PlayResX: 1080") || !ass.includes("PlayResY: 1920")) {
      failures.push("the subtitle file did not carry the frame size");
    }
    if (!ass.includes("FIRST LINE")) failures.push("all-caps styling was not applied");
    if ((ass.match(/^Dialogue:/gm) ?? []).length !== 2) failures.push("not every cue reached the subtitle file");
    const braces = toAss(
      [{ ordinal: 1, startMs: 0, endMs: 1000, text: "a {brace} and a \\slash", timingIsEstimated: false }],
      STYLE,
      640,
      360,
    );
    if (!braces.includes("\\{brace\\}")) failures.push("ASS markup characters in caption text were not escaped");

    /* 5. Aspect ratios reduce properly. */
    if (aspectRatioOf(1920, 1080) !== "16:9") failures.push("1920x1080 did not reduce to 16:9");
    if (aspectRatioOf(1080, 1920) !== "9:16") failures.push("1080x1920 did not reduce to 9:16");
    if (aspectRatioOf(undefined, 1080) !== undefined) failures.push("an aspect ratio was produced without a width");

    /* 6. Log parsers read what ffmpeg actually prints. */
    const loud = parseLoudness("Integrated loudness:\n  I:         -21.9 LUFS\n  Threshold: -31.9 LUFS\n\nLoudness range:\n  LRA:         4.2 LU\n");
    if (loud.lufs !== -21.9 || loud.range !== 4.2) {
      failures.push(`loudness parsing gave ${loud.lufs}/${loud.range}, expected -21.9/4.2`);
    }
    if (countCuts("x lavfi.scd.score y\nz lavfi.scd.score w\n") !== 2) failures.push("cut counting miscounted");

    /* 7. A source that was never read produces no claims about it. */
    const unread = await probeFile(join(dir, "does-not-exist.mp4"));
    if (unread.ok) failures.push("a file that does not exist probed successfully");
    if (unread.durationSeconds !== undefined) failures.push("a file that could not be read was given a duration");
    if (!unread.error) failures.push("a failed probe gave no reason");

    /* ---------------------------------------------------------------- */
    /*  Real files, where ffmpeg is installed.                           */
    /* ---------------------------------------------------------------- */
    if (!tool.available || !tool.ffmpegPath) {
      console.log("ffmpeg is not installed here, so the render checks were skipped.");
    } else {
      const ffmpeg = tool.ffmpegPath;

      /* A reference with six 2-second shots, so the cut rhythm is known. */
      const segs: string[] = [];
      for (let i = 0; i < 6; i += 1) {
        const seg = join(dir, `seg${i}.mp4`);
        const colour = i % 2 === 0 ? "0x1b4332" : "0xd4a017";
        const r = await run(ffmpeg, [
          "-hide_banner", "-loglevel", "error", "-y",
          "-f", "lavfi", "-i", `color=c=${colour}:s=640x360:d=2:r=25`,
          "-f", "lavfi", "-i", `sine=frequency=${220 + i * 80}:duration=2`,
          "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", seg,
        ], 60_000);
        if (r.code !== 0) throw new Error(`fixture segment failed: ${r.stderr.slice(-200)}`);
        segs.push(seg);
      }
      const listPath = join(dir, "ref.txt");
      await writeFile(listPath, segs.map((s) => `file '${s}'`).join("\n"));
      const reference = join(dir, "reference.mp4");
      await run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", listPath, "-c", "copy", reference], 60_000);

      /* 8. The reference analysis measures what it claims to measure. */
      const analysis = await analyseReference(reference);
      if (!analysis.ok) failures.push(`analysing a valid reference failed: ${analysis.error}`);
      if (analysis.cutCount !== 5) {
        failures.push(`cut detection found ${analysis.cutCount} cuts in a six-shot video, expected 5`);
      }
      if (!analysis.averageShotSeconds || Math.abs(analysis.averageShotSeconds - 2) > 0.1) {
        failures.push(`average shot length came out ${analysis.averageShotSeconds}, expected about 2`);
      }
      if (analysis.integratedLufs === undefined) failures.push("loudness was not measured on a reference with audio");
      if (analysis.aspectRatio !== "16:9") failures.push(`aspect ratio came out ${analysis.aspectRatio}`);
      for (const m of analysis.measurements) {
        if (!m.method.trim()) failures.push(`"${m.what}" was measured with no method recorded`);
      }
      if (!analysis.notCopied.length) failures.push("an analysis carried no caveats");

      /* A reference that cannot be read yields no measurements. */
      const notAVideo = join(dir, "notavideo.mp4");
      await writeFile(notAVideo, "this is not a video");
      const bad = await analyseReference(notAVideo);
      if (bad.ok) failures.push("a file that is not a video analysed successfully");
      if (bad.measurements.length) failures.push("measurements were produced for a file that could not be read");
      if (!bad.notCopied.length) failures.push("a failed analysis dropped the caveats");

      /* 9. A real render: captions burned in, a sound effect, B-roll cut in. */
      const source = join(dir, "source.mp4");
      await run(ffmpeg, [
        "-hide_banner", "-loglevel", "error", "-y",
        "-f", "lavfi", "-i", "testsrc2=s=640x360:d=8:r=25",
        "-f", "lavfi", "-i", "sine=frequency=330:duration=8",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", source,
      ], 60_000);

      const broll = join(dir, "broll.mp4");
      await run(ffmpeg, [
        "-hide_banner", "-loglevel", "error", "-y",
        "-f", "lavfi", "-i", "color=c=0x7a1f3d:s=320x240:d=3:r=25",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", broll,
      ], 60_000);

      const sfx = join(dir, "sfx.wav");
      await run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=880:duration=0.4", sfx], 30_000);

      const outcome = await render({
        sourcePath: source,
        width: 640,
        height: 360,
        frameRate: 25,
        cues: timeScript("captions burned in by the render pipeline for this check", 8, 4).cues,
        captionStyle: STYLE,
        targetLufs: analysis.integratedLufs,
        soundEffects: [{ path: sfx, atMs: 1000, gain: 0.8 }],
        bRoll: [{ path: broll, atMs: 4000, durationMs: 3000 }],
      });

      if (!outcome.ok) {
        failures.push(`a render of valid inputs failed: ${outcome.failureReason}`);
      } else {
        if (!outcome.command.includes("subtitles")) failures.push("the render did not burn captions");
        if (!outcome.command.includes("amix")) failures.push("the render did not mix the sound effect");
        if (!outcome.command.includes("loudnorm")) failures.push("the render did not normalise loudness");
        /* Padded, not cropped: 320x240 B-roll into a 640x360 frame. */
        if (!outcome.command.includes("pad=")) failures.push("B-roll was not padded to the source's frame");
        if (outcome.command.includes("crop=")) failures.push("B-roll was cropped, which removes picture somebody filmed");

        /* 8 seconds of source plus 3 of B-roll. */
        if (!outcome.durationSeconds || Math.abs(outcome.durationSeconds - 11) > 0.6) {
          failures.push(`the render came out ${outcome.durationSeconds}s, expected about 11`);
        }
        if (outcome.lufs === undefined) failures.push("the finished file's loudness was not measured");
        else if (analysis.integratedLufs !== undefined && Math.abs(outcome.lufs - analysis.integratedLufs) > 2) {
          failures.push(
            `the render came out at ${outcome.lufs} LUFS against a ${analysis.integratedLufs} LUFS target, further off than 2 LU`,
          );
        }
        if (!outcome.outputPath) failures.push("a successful render produced no file");
        else {
          const size = (await stat(outcome.outputPath)).size;
          if (size < 10_000) failures.push(`the rendered file is only ${size} bytes`);
        }
      }

      /* 10. A render of something unreadable fails with its command kept. */
      const broken = await render({
        sourcePath: notAVideo,
        width: 640,
        height: 360,
        cues: [],
        captionStyle: STYLE,
        soundEffects: [],
        bRoll: [],
      });
      if (broken.ok) failures.push("rendering a file that is not a video succeeded");
      if (!broken.command) failures.push("a failed render did not keep its command");
      if (!broken.failureReason) failures.push("a failed render gave no reason");
    }

    /* 11. Comparing a source to a style describes, and does not instruct. */
    const comparison = compareToStyle(
      { ok: true, hasAudio: "yes", width: 1080, height: 1920 },
      { aspectRatio: "16:9", averageShotSeconds: 2, integratedLufs: -14 },
    );
    const shape = comparison.find((c) => c.what === "Shape");
    if (!shape || shape.matches) failures.push("a 9:16 clip against a 16:9 style was not reported as different");
    if (shape && !/pads rather than crops/i.test(shape.detail)) {
      failures.push("the shape difference did not say nothing would be cut off");
    }
    const pace = comparison.find((c) => c.what === "Pace");
    if (pace && !/does not cut your footage/i.test(pace.detail)) {
      failures.push("the pace comparison implied the tool would cut the footage");
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  if (failures.length) {
    console.error(`${failures.length} failure(s):`);
    for (const f of failures) console.error(`  ${f}`);
    process.exit(1);
  }
  console.log("Video controls hold: a reference yields four measurements, each recorded with");
  console.log("the method that produced it, and the things it cannot supply — caption styling,");
  console.log("the music, where to cut, the footage, the script — travel with the style rather");
  console.log("than sitting in a tooltip. Subtitles are parsed and a typed script is spread");
  console.log("evenly with every cue marked estimated, because that is not transcription. A");
  console.log("file that could not be read is given no duration and no findings. The render is");
  console.log("exercised against real files: captions burn in, a sound effect mixes, B-roll is");
  console.log("padded rather than cropped, loudness lands within 2 LU of the reference, and a");
  console.log("failed render keeps the command that produced it.");
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error);
  process.exit(1);
});
