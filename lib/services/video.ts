import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  clients,
  companies,
  referenceStyles,
  videoAssets,
  videoCaptions,
  videoPlacements,
  videoProjects,
  videoRenders,
} from "@/lib/db/schema";
import { tools } from "@/lib/video/ffmpeg";
import { aspectRatioOf, probeFile } from "@/lib/video/probe";
import { NOT_COPIED, analyseReference, compareToStyle } from "@/lib/video/analyse";
import { parseSubtitles, timeScript, type CaptionStyle, type Cue } from "@/lib/video/captions";
import { render } from "@/lib/video/render";
import {
  activeDriver,
  localPathFor,
  publicUrlFor,
  putFile,
  storageNote,
  type StorageDriver,
} from "@/lib/video/storage";

/** Everything the screens need to know about whether rendering is possible. */
export async function studioStatus() {
  const tool = await tools();
  return {
    ffmpeg: tool,
    storageDriver: activeDriver(),
    storageNote: storageNote(),
    /* There is no transcription here, and the screens say so in one voice. */
    transcription: {
      available: false,
      explanation:
        "There is no speech recognition in this installation, so captions are not generated from the audio. " +
        "Upload subtitles you already have, or type the script and it will be spread across the clip with every cue marked as estimated.",
    },
    soundEffects: {
      bundled: false,
      explanation:
        "No sound effect library ships with this product, because the ones worth having are licensed. Upload your own and they will be mixed in at the moments you choose.",
    },
  };
}

/** Stores an upload and probes it in the same step. */
export async function ingestAsset(options: {
  organisationId: string;
  userId?: string;
  clientId?: string;
  kind: "source" | "b_roll" | "sound_effect" | "reference" | "render";
  filename: string;
  mimeType?: string;
  data: Buffer;
}) {
  const db = await getDb();
  const stored = await putFile(options.organisationId, options.filename, options.data);
  const probe = await probeFile(stored.localPath);

  const [asset] = await db
    .insert(videoAssets)
    .values({
      organisationId: options.organisationId,
      clientId: options.clientId ?? null,
      kind: options.kind,
      filename: options.filename,
      storageKey: stored.key,
      storageDriver: stored.driver,
      mimeType: options.mimeType ?? null,
      bytes: stored.bytes,
      durationSeconds: probe.durationSeconds ?? null,
      width: probe.width ?? null,
      height: probe.height ?? null,
      frameRate: probe.frameRate ?? null,
      videoCodec: probe.videoCodec ?? null,
      audioCodec: probe.audioCodec ?? null,
      hasAudio: probe.hasAudio,
      probeError: probe.error ?? null,
      probedAt: new Date(),
      uploadedByUserId: options.userId,
    })
    .returning({ id: videoAssets.id });

  return { assetId: asset.id, probe, driver: stored.driver };
}

/** Analyses a reference and saves the measurements with their methods. */
export async function createStyleFromReference(options: {
  organisationId: string;
  assetId: string;
  name: string;
  userId?: string;
}) {
  const db = await getDb();
  const [asset] = await db
    .select()
    .from(videoAssets)
    .where(and(eq(videoAssets.organisationId, options.organisationId), eq(videoAssets.id, options.assetId)))
    .limit(1);
  if (!asset) throw new Error("No such reference.");

  const path = await localPathFor(asset.storageKey, asset.storageDriver as StorageDriver);
  const analysis = await analyseReference(path);

  const [style] = await db
    .insert(referenceStyles)
    .values({
      organisationId: options.organisationId,
      referenceAssetId: asset.id,
      name: options.name,
      aspectRatio: analysis.aspectRatio ?? null,
      width: analysis.probe.width ?? null,
      height: analysis.probe.height ?? null,
      frameRate: analysis.probe.frameRate ?? null,
      averageShotSeconds: analysis.averageShotSeconds ?? null,
      cutCount: analysis.cutCount ?? null,
      integratedLufs: analysis.integratedLufs ?? null,
      loudnessRange: analysis.loudnessRange ?? null,
      measurements: analysis.measurements,
      /* Saved on the style, so the caveats travel with every use of it. */
      notCopied: analysis.notCopied.length ? analysis.notCopied : NOT_COPIED,
      analysisError: analysis.error ?? null,
      createdByUserId: options.userId,
    })
    .returning({ id: referenceStyles.id });

  return { styleId: style.id, analysis };
}

/** Replaces a project's captions from a subtitle file or a typed script. */
export async function setCaptions(options: {
  organisationId: string;
  projectId: string;
  from: { kind: "subtitles"; content: string } | { kind: "script"; text: string };
}): Promise<{ count: number; estimated: boolean; note: string; error?: string; skipped: string[] }> {
  const db = await getDb();
  const [project] = await db
    .select()
    .from(videoProjects)
    .where(and(eq(videoProjects.organisationId, options.organisationId), eq(videoProjects.id, options.projectId)))
    .limit(1);
  if (!project) throw new Error("No such project.");

  let cues: Cue[] = [];
  let note = "";
  let error: string | undefined;
  let skipped: string[] = [];

  if (options.from.kind === "subtitles") {
    const parsed = parseSubtitles(options.from.content);
    cues = parsed.cues;
    error = parsed.error;
    skipped = parsed.skipped;
    note = parsed.cues.length
      ? `${parsed.cues.length} cues read from a ${parsed.format.toUpperCase()} file, with their own timings.`
      : "";
  } else {
    const [source] = project.sourceAssetId
      ? await db.select().from(videoAssets).where(eq(videoAssets.id, project.sourceAssetId)).limit(1)
      : [];
    const style = project.styleId
      ? (await db.select().from(referenceStyles).where(eq(referenceStyles.id, project.styleId)).limit(1))[0]
      : undefined;
    const result = timeScript(
      options.from.text,
      source?.durationSeconds ?? 0,
      style?.captionWordsPerCue ?? 4,
    );
    cues = result.cues;
    error = result.error;
    note = result.note;
  }

  if (cues.length) {
    await db.delete(videoCaptions).where(eq(videoCaptions.projectId, project.id));
    await db.insert(videoCaptions).values(
      cues.map((c) => ({
        organisationId: options.organisationId,
        projectId: project.id,
        ordinal: c.ordinal,
        startMs: c.startMs,
        endMs: c.endMs,
        text: c.text,
        timingIsEstimated: c.timingIsEstimated ? "true" : "false",
      })),
    );
    await db
      .update(videoProjects)
      .set({
        captionSource: options.from.kind === "subtitles" ? "uploaded_subtitles" : "typed_script",
        updatedAt: new Date(),
      })
      .where(eq(videoProjects.id, project.id));
  }

  return { count: cues.length, estimated: cues.some((c) => c.timingIsEstimated), note, error, skipped };
}

/** Runs a render and records what it did, succeed or fail. */
export async function runRender(options: {
  organisationId: string;
  projectId: string;
  userId?: string;
}) {
  const db = await getDb();
  const detail = await projectDetail(options.organisationId, options.projectId);
  if (!detail) throw new Error("No such project.");
  const { project, source, style, captions, placements } = detail;

  if (!source) throw new Error("This project has no source clip.");
  if (!source.width || !source.height) {
    throw new Error("The source clip's size is not known, so there is nothing to render into.");
  }

  const [renderRow] = await db
    .insert(videoRenders)
    .values({ organisationId: options.organisationId, projectId: project.id, state: "running", runByUserId: options.userId })
    .returning({ id: videoRenders.id });

  await db.update(videoProjects).set({ state: "rendering", updatedAt: new Date() }).where(eq(videoProjects.id, project.id));

  try {
    const sourcePath = await localPathFor(source.storageKey, source.storageDriver as StorageDriver);
    const soundEffects = await Promise.all(
      placements
        .filter((p) => p.placement.kind === "sound_effect")
        .map(async (p) => ({
          path: await localPathFor(p.asset.storageKey, p.asset.storageDriver as StorageDriver),
          atMs: p.placement.atMs,
          gain: p.placement.gain,
        })),
    );
    const bRoll = await Promise.all(
      placements
        .filter((p) => p.placement.kind === "b_roll")
        .map(async (p) => ({
          path: await localPathFor(p.asset.storageKey, p.asset.storageDriver as StorageDriver),
          atMs: p.placement.atMs,
          durationMs: p.placement.durationMs ?? undefined,
        })),
    );

    const captionStyle: CaptionStyle = {
      font: style?.captionFont ?? "DejaVu Sans",
      sizePx: style?.captionSizePx ?? 28,
      colour: style?.captionColour ?? "#FFFFFF",
      outline: style?.captionOutline ?? "#000000",
      position: (style?.captionPosition ?? "bottom") as "bottom",
      allCaps: style?.captionAllCaps === "true",
    };

    const outcome = await render({
      sourcePath,
      width: source.width,
      height: source.height,
      frameRate: source.frameRate ?? undefined,
      cues: captions.map((c) => ({
        ordinal: c.ordinal,
        startMs: c.startMs,
        endMs: c.endMs,
        text: c.text,
        timingIsEstimated: c.timingIsEstimated === "true",
      })),
      captionStyle,
      targetLufs: style?.integratedLufs ?? undefined,
      soundEffects,
      bRoll,
    });

    if (!outcome.ok || !outcome.outputPath) {
      await db
        .update(videoRenders)
        .set({
          state: "failed",
          command: outcome.command,
          log: outcome.log,
          failureReason: outcome.failureReason,
          elapsedMs: outcome.elapsedMs,
          finishedAt: new Date(),
        })
        .where(eq(videoRenders.id, renderRow.id));
      await db.update(videoProjects).set({ state: "failed", updatedAt: new Date() }).where(eq(videoProjects.id, project.id));
      return { ok: false as const, renderId: renderRow.id, reason: outcome.failureReason };
    }

    const { readFile } = await import("node:fs/promises");
    const bytes = await readFile(outcome.outputPath);
    const ingested = await ingestAsset({
      organisationId: options.organisationId,
      userId: options.userId,
      kind: "render",
      filename: `${project.name.replace(/[^a-zA-Z0-9]+/g, "-").toLowerCase()}.mp4`,
      mimeType: "video/mp4",
      data: bytes,
    });

    await db
      .update(videoRenders)
      .set({
        state: "succeeded",
        outputAssetId: ingested.assetId,
        command: outcome.command,
        log: outcome.log,
        elapsedMs: outcome.elapsedMs,
        outputDurationSeconds: outcome.durationSeconds ?? null,
        outputLufs: outcome.lufs ?? null,
        finishedAt: new Date(),
      })
      .where(eq(videoRenders.id, renderRow.id));
    await db.update(videoProjects).set({ state: "rendered", updatedAt: new Date() }).where(eq(videoProjects.id, project.id));

    return {
      ok: true as const,
      renderId: renderRow.id,
      assetId: ingested.assetId,
      durationSeconds: outcome.durationSeconds,
      lufs: outcome.lufs,
      elapsedMs: outcome.elapsedMs,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "The render failed.";
    await db
      .update(videoRenders)
      .set({ state: "failed", failureReason: reason, finishedAt: new Date() })
      .where(eq(videoRenders.id, renderRow.id));
    await db.update(videoProjects).set({ state: "failed", updatedAt: new Date() }).where(eq(videoProjects.id, project.id));
    return { ok: false as const, renderId: renderRow.id, reason };
  }
}

/* -------------------------------------------------------------------------- */
/*  Reading                                                                   */
/* -------------------------------------------------------------------------- */

export async function assets(organisationId: string, kind?: "source" | "b_roll" | "sound_effect" | "reference" | "render") {
  const db = await getDb();
  const rows = await db
    .select()
    .from(videoAssets)
    .where(
      and(eq(videoAssets.organisationId, organisationId), kind ? eq(videoAssets.kind, kind) : undefined),
    )
    .orderBy(desc(videoAssets.createdAt));
  return rows.map((a) => ({
    ...a,
    url: publicUrlFor(a.storageKey, a.storageDriver as StorageDriver),
    aspectRatio: aspectRatioOf(a.width ?? undefined, a.height ?? undefined),
  }));
}

export async function styles(organisationId: string) {
  const db = await getDb();
  return db
    .select()
    .from(referenceStyles)
    .where(eq(referenceStyles.organisationId, organisationId))
    .orderBy(asc(referenceStyles.name));
}

export async function projectList(organisationId: string) {
  const db = await getDb();
  return db
    .select({
      project: videoProjects,
      styleName: referenceStyles.name,
      sourceName: videoAssets.filename,
      sourceDuration: videoAssets.durationSeconds,
      clientName: companies.name,
    })
    .from(videoProjects)
    .leftJoin(referenceStyles, eq(videoProjects.styleId, referenceStyles.id))
    .leftJoin(videoAssets, eq(videoProjects.sourceAssetId, videoAssets.id))
    .leftJoin(clients, eq(videoProjects.clientId, clients.id))
    .leftJoin(companies, eq(clients.companyId, companies.id))
    .where(eq(videoProjects.organisationId, organisationId))
    .orderBy(desc(videoProjects.updatedAt));
}

export async function projectDetail(organisationId: string, projectId: string) {
  const db = await getDb();
  const [project] = await db
    .select()
    .from(videoProjects)
    .where(and(eq(videoProjects.organisationId, organisationId), eq(videoProjects.id, projectId)))
    .limit(1);
  if (!project) return undefined;

  const [source] = project.sourceAssetId
    ? await db.select().from(videoAssets).where(eq(videoAssets.id, project.sourceAssetId)).limit(1)
    : [];
  const [style] = project.styleId
    ? await db.select().from(referenceStyles).where(eq(referenceStyles.id, project.styleId)).limit(1)
    : [];

  const [captions, placementRows, renders] = await Promise.all([
    db.select().from(videoCaptions).where(eq(videoCaptions.projectId, project.id)).orderBy(asc(videoCaptions.ordinal)),
    db.select().from(videoPlacements).where(eq(videoPlacements.projectId, project.id)).orderBy(asc(videoPlacements.atMs)),
    db.select().from(videoRenders).where(eq(videoRenders.projectId, project.id)).orderBy(desc(videoRenders.startedAt)),
  ]);

  const placementAssets = placementRows.length
    ? await db.select().from(videoAssets).where(inArray(videoAssets.id, placementRows.map((p) => p.assetId)))
    : [];
  const assetById = new Map(placementAssets.map((a) => [a.id, a]));

  const placements = placementRows
    .filter((p) => assetById.has(p.assetId))
    .map((placement) => ({ placement, asset: assetById.get(placement.assetId)! }));

  const outputs = renders.filter((r) => r.outputAssetId).map((r) => r.outputAssetId as string);
  const outputAssets = outputs.length
    ? await db.select().from(videoAssets).where(inArray(videoAssets.id, outputs))
    : [];
  const outputById = new Map(
    outputAssets.map((a) => [a.id, { ...a, url: publicUrlFor(a.storageKey, a.storageDriver as StorageDriver) }]),
  );

  return {
    project,
    source: source
      ? { ...source, url: publicUrlFor(source.storageKey, source.storageDriver as StorageDriver) }
      : undefined,
    style,
    captions,
    placements,
    renders,
    outputById,
    comparison:
      source && style
        ? compareToStyle(
            {
              ok: true,
              hasAudio: source.hasAudio as "yes",
              width: source.width ?? undefined,
              height: source.height ?? undefined,
            },
            style,
          )
        : [],
  };
}

export function formatMs(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
