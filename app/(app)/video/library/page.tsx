import { requireSession } from "@/lib/services/session";
import { assets, studioStatus } from "@/lib/services/video";
import { Upload } from "../video-client";
import { Badge, Card, CardHeader, Empty, Notice, PageHeader, TableWrap, Td, Th } from "@/components/ui";
import { formatDate, formatNumber, humanise } from "@/lib/format";

export const dynamic = "force-dynamic";

const KIND_TONE: Record<string, "accent" | "info" | "neutral" | "positive"> = {
  source: "accent",
  reference: "info",
  b_roll: "neutral",
  sound_effect: "neutral",
  render: "positive",
};

export default async function LibraryPage() {
  const session = await requireSession();
  const [status, all] = await Promise.all([studioStatus(), assets(session.organisationId)]);
  const unreadable = all.filter((a) => a.probeError);

  return (
    <>
      <PageHeader
        eyebrow="Video studio"
        title="Media library"
        description="Everything uploaded, with what was actually read from it."
      />

      <Notice tone={status.storageDriver === "blob" ? "info" : "caution"} title="Where these files live">
        {status.storageNote}
      </Notice>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader title="Upload B-roll" description="Cut into an edit at a moment you choose." />
          <Upload kind="b_roll" label="B-roll clip" accept="video/*" hint="Padded to your clip's frame, never cropped." />
        </Card>
        <Card>
          <CardHeader title="Upload a sound effect" description={status.soundEffects.explanation} />
          <Upload kind="sound_effect" label="Audio file" accept="audio/*,video/*" hint="Mixed in at the moment you place it." />
        </Card>
      </div>

      {unreadable.length ? (
        <div className="mt-4">
          <Notice tone="caution" title={`${unreadable.length} ${unreadable.length === 1 ? "file" : "files"} could not be read`}>
            They are kept and listed, with no length or size claimed for them. A file that failed to read is not
            a file of zero seconds.
          </Notice>
        </div>
      ) : null}

      <Card className="mt-4">
        <CardHeader title={`Files · ${formatNumber(all.length)}`} />
        {all.length ? (
          <TableWrap>
            <thead>
              <tr>
                <Th>File</Th>
                <Th>Kind</Th>
                <Th align="right">Length</Th>
                <Th align="right">Size</Th>
                <Th>Audio</Th>
                <Th align="right">Uploaded</Th>
              </tr>
            </thead>
            <tbody>
              {all.map((a) => (
                <tr key={a.id} className="border-t border-line align-top">
                  <Td>
                    <a href={a.url} target="_blank" rel="noreferrer noopener" className="text-[12.5px] font-medium hover:text-accent hover:underline">
                      {a.filename}
                    </a>
                    {a.probeError ? (
                      <p className="mt-0.5 max-w-[46ch] text-[11px] leading-snug text-caution">{a.probeError}</p>
                    ) : a.width && a.height ? (
                      <p className="mt-0.5 text-[11px] text-faint">
                        {a.width} × {a.height}
                        {a.aspectRatio ? ` (${a.aspectRatio})` : ""}
                        {a.frameRate ? ` · ${a.frameRate} fps` : ""}
                      </p>
                    ) : null}
                  </Td>
                  <Td>
                    <Badge tone={KIND_TONE[a.kind] ?? "neutral"}>{humanise(a.kind)}</Badge>
                  </Td>
                  <Td align="right">
                    <span className="tnum text-[12.5px]">
                      {a.durationSeconds === null ? "—" : `${a.durationSeconds.toFixed(1)}s`}
                    </span>
                  </Td>
                  <Td align="right">
                    <span className="tnum text-[12.5px]">{(a.bytes / 1_048_576).toFixed(1)} MB</span>
                  </Td>
                  <Td>
                    <span className="text-[12px] text-muted">
                      {a.hasAudio === "yes" ? "Yes" : a.hasAudio === "no" ? "None" : "Not known"}
                    </span>
                  </Td>
                  <Td align="right">
                    <span className="text-[11.5px] text-faint">{formatDate(a.createdAt)}</span>
                  </Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        ) : (
          <Empty title="Nothing uploaded" detail="Upload footage, a reference, B-roll or a sound effect." />
        )}
      </Card>
    </>
  );
}
