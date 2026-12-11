import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/services/session";
import { assets, formatMs, projectDetail, studioStatus } from "@/lib/services/video";
import { removePlacementAction } from "@/app/actions";
import { AddPlacement, RenderProject, SetCaptions } from "../video-client";
import {
  Badge,
  Card,
  CardHeader,
  Detail,
  Empty,
  Notice,
  PageHeader,
  Stat,
  Stripe,
  TableWrap,
  Td,
  Th,
  buttonClass,
} from "@/components/ui";
import { formatDateTime, formatNumber } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function VideoProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireSession();
  const org = session.organisationId;

  const [detail, status, bRoll, soundEffects] = await Promise.all([
    projectDetail(org, id),
    studioStatus(),
    assets(org, "b_roll"),
    assets(org, "sound_effect"),
  ]);
  if (!detail) notFound();

  const { project, source, style, captions, placements, renders, outputById, comparison } = detail;

  const blockedBy: string[] = [];
  if (!source) blockedBy.push("There is no source clip on this edit.");
  if (source?.probeError) blockedBy.push(`The source clip could not be read: ${source.probeError}`);
  if (!status.ffmpeg.available) blockedBy.push(status.ffmpeg.reason ?? "ffmpeg is not available here.");

  const estimatedCues = captions.filter((c) => c.timingIsEstimated === "true").length;
  const latest = renders[0];

  const seconds = source?.durationSeconds ?? 0;
  const estimateNote = seconds
    ? `About ${seconds.toFixed(0)} seconds of footage${placements.length ? `, plus ${placements.filter((p) => p.placement.kind === "b_roll").length} B-roll insert(s)` : ""}. Rendering runs several ffmpeg passes and is not instant; the page waits for it.`
    : "The source clip's length is not known, so there is no estimate to give.";

  return (
    <>
      <PageHeader
        eyebrow={
          <>
            <Link href="/video" className="hover:underline">
              Video studio
            </Link>{" "}
            / Edit
          </>
        }
        title={project.name}
        description={source ? `${source.filename}${source.durationSeconds ? ` · ${source.durationSeconds.toFixed(1)}s` : ""}` : "No source clip"}
        actions={<Badge tone={project.state === "rendered" ? "positive" : project.state === "failed" ? "critical" : "neutral"}>{project.state}</Badge>}
      />

      {source?.probeError ? (
        <Notice tone="critical" title="The source clip could not be read">
          {source.probeError} Nothing is assumed about its length or size, and it cannot be rendered.
        </Notice>
      ) : null}

      {style ? (
        <Notice tone="info" title={`Working towards "${style.name}"`}>
          <ul className="flex flex-col gap-1">
            {comparison.map((c) => (
              <li key={c.what}>
                <span className="font-medium">{c.what}:</span> {c.detail}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11.5px]">
            {style.notCopied.length} things this style could not learn from the reference are listed on{" "}
            <Link href="/video/styles" className="font-medium text-accent underline">
              the style
            </Link>
            .
          </p>
        </Notice>
      ) : (
        <Notice tone="neutral" title="No style on this edit">
          Captions will use the defaults and the loudness will be left as it is. Measure a reference to work
          towards something.
        </Notice>
      )}

      <div className="mt-4 grid gap-3 sm:grid-cols-4">
        <Stat label="Captions" value={formatNumber(captions.length)} sub={estimatedCues ? `${estimatedCues} estimated` : undefined} tone={estimatedCues ? "caution" : "neutral"} />
        <Stat label="B-roll inserts" value={formatNumber(placements.filter((p) => p.placement.kind === "b_roll").length)} />
        <Stat label="Sound effects" value={formatNumber(placements.filter((p) => p.placement.kind === "sound_effect").length)} />
        <Stat label="Renders" value={formatNumber(renders.length)} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <div className="flex flex-col gap-4">
          {source ? (
            <Card>
              <CardHeader title="Your footage" />
              <video src={source.url} controls className="w-full rounded-card border border-line bg-black" />
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <Detail label="Size">
                  {source.width && source.height ? `${source.width} × ${source.height}` : "Not known"}
                </Detail>
                <Detail label="Audio">{source.hasAudio === "yes" ? "Yes" : source.hasAudio === "no" ? "None" : "Not known"}</Detail>
              </div>
            </Card>
          ) : null}

          <Card>
            <CardHeader
              title="Captions"
              description={status.transcription.explanation}
            />
            <SetCaptions projectId={project.id} />
            {captions.length ? (
              <div className="mt-4 border-t border-line pt-3">
                {estimatedCues ? (
                  <div className="mb-3">
                    <Notice tone="caution" title={`${estimatedCues} of these timings are estimated`}>
                      They came from spreading a script evenly across the clip, which is not transcription. They
                      will drift against what is actually said, so check them before you publish.
                    </Notice>
                  </div>
                ) : null}
                <TableWrap>
                  <thead>
                    <tr>
                      <Th>#</Th>
                      <Th>From</Th>
                      <Th>To</Th>
                      <Th>Text</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {captions.map((c) => (
                      <tr key={c.id} className="border-t border-line">
                        <Td>
                          <span className="tnum text-[12px] text-faint">{c.ordinal}</span>
                        </Td>
                        <Td>
                          <span className="tnum text-[12px]">{formatMs(c.startMs)}</span>
                        </Td>
                        <Td>
                          <span className="tnum text-[12px]">{formatMs(c.endMs)}</span>
                        </Td>
                        <Td>
                          <span className="text-[12.5px]">{c.text}</span>
                          {c.timingIsEstimated === "true" ? (
                            <Badge tone="caution" title="Timed by even spacing, not transcription.">
                              estimated
                            </Badge>
                          ) : null}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </TableWrap>
              </div>
            ) : null}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader title="Render" />
            <RenderProject projectId={project.id} blockedBy={blockedBy} estimateNote={estimateNote} />
          </Card>

          <Card>
            <CardHeader title="B-roll and sound effects" description="Placed at a moment in your clip." />
            <AddPlacement
              projectId={project.id}
              bRoll={bRoll.map((a) => ({ id: a.id, filename: a.filename, durationSeconds: a.durationSeconds }))}
              soundEffects={soundEffects.map((a) => ({ id: a.id, filename: a.filename }))}
            />
            {placements.length ? (
              <ul className="mt-4 flex flex-col divide-y divide-line border-t border-line">
                {placements.map(({ placement, asset }) => (
                  <li key={placement.id} className="flex items-center justify-between gap-2 py-2">
                    <span className="min-w-0 text-[12.5px]">
                      <Badge tone={placement.kind === "b_roll" ? "accent" : "info"}>
                        {placement.kind === "b_roll" ? "B-roll" : "Sound"}
                      </Badge>{" "}
                      <span className="truncate">{asset.filename}</span>
                      <span className="tnum text-faint">
                        {" "}
                        at {(placement.atMs / 1000).toFixed(1)}s
                        {placement.durationMs ? ` for ${(placement.durationMs / 1000).toFixed(1)}s` : ""}
                      </span>
                    </span>
                    <form action={removePlacementAction}>
                      <input type="hidden" name="placementId" value={placement.id} />
                      <input type="hidden" name="projectId" value={project.id} />
                      <button type="submit" className={buttonClass("ghost", "text-[11.5px] px-2 py-0.5")}>
                        Remove
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>

          <Card>
            <CardHeader title={`Renders · ${formatNumber(renders.length)}`} />
            {renders.length ? (
              <ul className="flex flex-col gap-3">
                {renders.map((r) => {
                  const output = r.outputAssetId ? outputById.get(r.outputAssetId) : undefined;
                  return (
                    <li key={r.id} className="relative overflow-hidden rounded-card border border-line bg-sunken p-2.5">
                      <Stripe tone={r.state === "succeeded" ? "positive" : r.state === "failed" ? "critical" : "info"} />
                      <div className="flex flex-wrap items-baseline justify-between gap-2 pl-1">
                        <span className="text-[12.5px] font-semibold">{r.state}</span>
                        <span className="text-[11px] text-faint">{formatDateTime(r.startedAt)}</span>
                      </div>
                      {r.state === "succeeded" ? (
                        <p className="tnum mt-0.5 pl-1 text-[11.5px] text-muted">
                          {r.outputDurationSeconds?.toFixed(1) ?? "?"}s
                          {r.outputLufs !== null ? ` · measured ${r.outputLufs} LUFS` : ""}
                          {r.elapsedMs ? ` · took ${(r.elapsedMs / 1000).toFixed(1)}s` : ""}
                        </p>
                      ) : null}
                      {r.failureReason ? (
                        <p className="mt-0.5 pl-1 text-[11.5px] leading-snug text-critical">{r.failureReason}</p>
                      ) : null}
                      {output ? (
                        <div className="mt-2 pl-1">
                          <video src={output.url} controls className="w-full rounded-card border border-line bg-black" />
                          <a
                            href={output.url}
                            download
                            className="mt-1 inline-block text-[12px] font-medium text-accent hover:underline"
                          >
                            Download
                          </a>
                        </div>
                      ) : null}
                      {r.command ? (
                        <details className="mt-2 pl-1">
                          <summary className="cursor-pointer text-[11.5px] text-muted">
                            The exact ffmpeg commands
                          </summary>
                          <pre className="mt-1 max-h-64 overflow-auto rounded-card bg-raised p-2 font-mono text-[10.5px] leading-snug">
                            {r.command}
                          </pre>
                        </details>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <Empty title="Not rendered yet" detail="Nothing is produced until you ask for it." />
            )}
          </Card>
        </div>
      </div>

      {latest?.state === "failed" && latest.log ? (
        <Card className="mt-4">
          <CardHeader title="Why the last render failed" description="The tail of ffmpeg's own output." />
          <pre className="max-h-80 overflow-auto rounded-card bg-sunken p-3 font-mono text-[10.5px] leading-snug">
            {latest.log}
          </pre>
        </Card>
      ) : null}
    </>
  );
}
