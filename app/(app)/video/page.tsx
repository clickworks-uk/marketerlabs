import Link from "next/link";
import { requireSession } from "@/lib/services/session";
import { assets, projectList, studioStatus, styles } from "@/lib/services/video";
import { NewProject, Upload } from "./video-client";
import { Badge, Card, CardHeader, Empty, Notice, PageHeader, Stat } from "@/components/ui";
import { formatNumber, formatRelative } from "@/lib/format";

export const dynamic = "force-dynamic";

const STATE_TONE: Record<string, "neutral" | "accent" | "positive" | "caution" | "critical"> = {
  draft: "neutral",
  ready: "info" as "accent",
  rendering: "accent",
  rendered: "positive",
  failed: "critical",
};

export default async function VideoPage() {
  const session = await requireSession();
  const org = session.organisationId;

  const [status, sources, references, styleRows, projects] = await Promise.all([
    studioStatus(),
    assets(org, "source"),
    assets(org, "reference"),
    styles(org),
    projectList(org),
  ]);

  const rendered = projects.filter((p) => p.project.state === "rendered");

  return (
    <>
      <PageHeader
        eyebrow="Video studio"
        title="Video"
        description="Measure a reference, cut your own footage towards it, burn in captions, mix your sound effects and drop in B-roll. Everything here is done by ffmpeg on real files."
      />

      {!status.ffmpeg.available ? (
        <Notice tone="critical" title="ffmpeg is not installed where this is running">
          {status.ffmpeg.reason} Uploading, styles, captions and placements all still work; only measuring and
          rendering need it.
        </Notice>
      ) : null}

      <Notice tone="info" title="What this studio does not do">
        <ul className="flex list-disc flex-col gap-1 pl-4">
          <li>{status.transcription.explanation}</li>
          <li>{status.soundEffects.explanation}</li>
          <li>
            A reference is measured, not copied. The caption styling, the music and where to cut are not read out
            of it, and each style lists exactly what it could and could not learn.
          </li>
        </ul>
      </Notice>

      <div className="mt-4 grid gap-3 sm:grid-cols-4">
        <Stat label="Edits" value={formatNumber(projects.length)} />
        <Stat label="Rendered" value={formatNumber(rendered.length)} tone={rendered.length ? "positive" : "neutral"} />
        <Stat label="Styles" value={formatNumber(styleRows.length)} />
        <Stat
          label="Clips uploaded"
          value={formatNumber(sources.length)}
          sub={status.storageDriver === "blob" ? "Stored in Blob" : "Stored on disk"}
        />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Upload your footage" description="The clip you want edited." />
          <Upload
            kind="source"
            label="Video file"
            accept="video/*"
            hint="Read with ffprobe on upload, so its real length and size are known rather than assumed."
          />
        </Card>
        <Card>
          <CardHeader
            title="Upload a reference"
            description="A video whose feel you want to work towards."
            action={
              <Link href="/video/styles" className="text-[12.5px] font-medium text-accent hover:underline">
                Styles →
              </Link>
            }
          />
          <Upload
            kind="reference"
            label="Reference video"
            accept="video/*"
            hint="Measured for shape, frame rate, cut rhythm and loudness. Nothing visual is taken from it."
          />
        </Card>
      </div>

      {sources.length ? (
        <Card className="mt-4">
          <CardHeader title="Start an edit" />
          <NewProject
            sources={sources.map((s) => ({ id: s.id, filename: s.filename }))}
            styles={styleRows.map((s) => ({ id: s.id, name: s.name }))}
          />
        </Card>
      ) : null}

      <Card className="mt-4">
        <CardHeader
          title={`Edits · ${formatNumber(projects.length)}`}
          action={
            <Link href="/video/library" className="text-[12.5px] font-medium text-accent hover:underline">
              Media library →
            </Link>
          }
        />
        {projects.length ? (
          <ul className="flex flex-col divide-y divide-line">
            {projects.map(({ project, styleName, sourceName, sourceDuration, clientName }) => (
              <li key={project.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <Link
                    href={`/video/${project.id}`}
                    className="text-[13px] font-medium hover:text-accent hover:underline"
                  >
                    {project.name}
                  </Link>
                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
                    <Badge tone={STATE_TONE[project.state] ?? "neutral"}>{project.state}</Badge>
                    {sourceName ? (
                      <span>
                        {sourceName}
                        {sourceDuration ? ` · ${sourceDuration.toFixed(1)}s` : ""}
                      </span>
                    ) : (
                      <span className="text-caution">no source clip</span>
                    )}
                    {styleName ? <span>style: {styleName}</span> : null}
                    {clientName ? <span>{clientName}</span> : null}
                  </p>
                </div>
                <span className="shrink-0 text-[11.5px] text-faint">{formatRelative(project.updatedAt)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty
            title="No edits yet"
            detail={
              sources.length
                ? "Start one above."
                : "Upload a clip first. Nothing is rendered until you ask for it, and the render reports what it actually produced rather than what it intended to."
            }
          />
        )}
      </Card>

      {references.length && !styleRows.length ? (
        <div className="mt-4">
          <Notice tone="caution" title="You have a reference but no style">
            A reference on its own does nothing.{" "}
            <Link href="/video/styles" className="font-medium text-accent underline">
              Measure it
            </Link>{" "}
            to turn it into something an edit can use.
          </Notice>
        </div>
      ) : null}
    </>
  );
}
