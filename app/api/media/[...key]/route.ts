import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { videoAssets } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { readStored } from "@/lib/video/storage";

/**
 * Serves locally stored media.
 *
 * Deliberately looks the key up as an asset belonging to the caller's
 * organisation rather than reading the path it was handed. A route that
 * serves whatever path arrives is a route that serves other people's files.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ key: string[] }> },
) {
  const session = await requireSession();
  const { key } = await params;
  const storageKey = decodeURIComponent(key.join("/"));

  const db = await getDb();
  const [asset] = await db
    .select()
    .from(videoAssets)
    .where(
      and(eq(videoAssets.organisationId, session.organisationId), eq(videoAssets.storageKey, storageKey)),
    )
    .limit(1);

  if (!asset) return new Response("Not found", { status: 404 });

  try {
    const bytes = await readStored(asset.storageKey, asset.storageDriver as "local");
    return new Response(new Uint8Array(bytes), {
      headers: {
        "content-type": asset.mimeType ?? "application/octet-stream",
        "content-length": String(bytes.byteLength),
        "cache-control": "private, max-age=3600",
      },
    });
  } catch {
    return new Response("The file is recorded but its bytes are gone.", { status: 410 });
  }
}
