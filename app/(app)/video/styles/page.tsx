import Link from "next/link";
import { requireSession } from "@/lib/services/session";
import { assets, studioStatus, styles } from "@/lib/services/video";
import { AnalyseReference, Upload } from "../video-client";
import { Badge, Card, CardHeader, Empty, Notice, PageHeader, Stripe } from "@/components/ui";
import { formatDate, formatNumber } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function StylesPage() {
  const session = await requireSession();
  const org = session.organisationId;

  const [status, references, styleRows] = await Promise.all([
    studioStatus(),
    assets(org, "reference"),
    styles(org),
  ]);

  return (
    <>
      <PageHeader
        eyebrow="Video studio"
        title="Reference styles"
        description="What a reference video can tell you, measured; and what it cannot, written down beside it."
      />

      <Notice tone="info" title="Measured, not copied">
        Four things come out of a reference: its shape, its frame rate, how often it cuts, and how loud it is.
        Each is measured by a named method and shown with it. Everything else people mean by &ldquo;make it like
        this one&rdquo; is not in the file in a form any tool can extract, and each style says so in its own
        words rather than leaving you to assume.
      </Notice>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Upload a reference" />
          <Upload
            kind="reference"
            label="Reference video"
            accept="video/*"
            hint="Nothing visual is taken from it. Your footage stays your footage."
          />
        </Card>
        <Card>
          <CardHeader title="Measure it" description={status.ffmpeg.available ? undefined : "ffmpeg is not available here, so this will not run."} />
          <AnalyseReference references={references.map((r) => ({ id: r.id, filename: r.filename }))} />
        </Card>
      </div>

      <div className="mt-4 flex flex-col gap-4">
        {styleRows.length ? (
          styleRows.map((style) => (
            <Card key={style.id}>
              <CardHeader
                title={style.name}
                description={`Measured ${formatDate(style.createdAt)}`}
                action={
                  style.aspectRatio ? <Badge tone="accent">{style.aspectRatio}</Badge> : null
                }
              />

              {style.analysisError ? (
                <Notice tone="critical" title="This reference could not be measured">
                  {style.analysisError} The style exists but carries no measurements, so an edit using it will
                  fall back to defaults rather than to anything from your reference.
                </Notice>
              ) : null}

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-faint">
                    What was measured
                  </p>
                  {style.measurements.length ? (
                    <ul className="flex flex-col divide-y divide-line">
                      {style.measurements.map((m, i) => (
                        <li key={i} className="py-2">
                          <div className="flex items-baseline justify-between gap-3">
                            <span className="text-[12.5px] font-medium">{m.what}</span>
                            <span className="tnum text-[12.5px] font-semibold">{m.value}</span>
                          </div>
                          <p className="mt-0.5 text-[11px] leading-snug text-faint">{m.method}</p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[12.5px] text-faint">Nothing was measured.</p>
                  )}
                </div>

                <div>
                  <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-faint">
                    What a reference cannot give you
                  </p>
                  <ul className="flex flex-col gap-1.5">
                    {style.notCopied.map((n, i) => (
                      <li
                        key={i}
                        className="relative overflow-hidden rounded-card border border-line bg-sunken px-2.5 py-2"
                      >
                        <Stripe tone="info" />
                        <p className="pl-1 text-[12px] font-semibold">{n.what}</p>
                        <p className="mt-0.5 pl-1 text-[11px] leading-snug text-muted">{n.why}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="mt-3 border-t border-line pt-2">
                <p className="text-[11.5px] leading-relaxed text-muted">
                  <span className="font-medium">Caption styling for this style:</span> {style.captionFont} at{" "}
                  {style.captionSizePx}px, {style.captionColour} on {style.captionOutline},{" "}
                  {style.captionPosition}, {style.captionWordsPerCue} words a cue
                  {style.captionAllCaps === "true" ? ", all caps" : ""}. Chosen here, not read from the reference.
                </p>
              </div>
            </Card>
          ))
        ) : (
          <Empty
            title="No styles yet"
            detail="Upload a reference and measure it. You will get four numbers and an honest list of what those numbers do not cover."
          />
        )}
      </div>

      {!references.length ? null : (
        <p className="mt-4 text-[11.5px] text-faint">
          {formatNumber(references.length)} reference{references.length === 1 ? "" : "s"} uploaded.{" "}
          <Link href="/video/library" className="font-medium text-accent underline">
            Media library
          </Link>
        </p>
      )}
    </>
  );
}
