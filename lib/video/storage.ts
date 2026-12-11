import { mkdir, readFile, writeFile, stat, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";

/**
 * Where uploaded media lives.
 *
 * Local disk by default, which is what a self-hosted install wants. On a
 * serverless host the filesystem is ephemeral and read-only outside /tmp, so
 * `BLOB_READ_WRITE_TOKEN` switches this to Vercel Blob. The driver used is
 * recorded on every asset rather than assumed, because a file written to a
 * container's disk and one written to object storage have very different
 * lifetimes and the user should be able to tell which they have.
 */

export const MEDIA_ROOT = resolve(process.env.MEDIA_ROOT ?? "./data/media");
export type StorageDriver = "local" | "blob";

export function activeDriver(): StorageDriver {
  return process.env.BLOB_READ_WRITE_TOKEN ? "blob" : "local";
}

/** Whether writes will survive. Said plainly wherever uploads are offered. */
export function storageNote(): string {
  return activeDriver() === "blob"
    ? "Files are stored in Vercel Blob and persist."
    : `Files are stored on disk under ${MEDIA_ROOT}. On a serverless host that directory does not survive a restart; set BLOB_READ_WRITE_TOKEN to store them in Vercel Blob instead.`;
}

function safeName(filename: string): string {
  return filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120) || "upload";
}

export interface StoredFile {
  key: string;
  driver: StorageDriver;
  bytes: number;
  /** A path ffmpeg can read. For blob storage this is a temporary copy. */
  localPath: string;
}

/** Writes bytes and returns where they went. */
export async function putFile(
  organisationId: string,
  filename: string,
  data: Buffer,
): Promise<StoredFile> {
  const driver = activeDriver();
  const key = `${organisationId}/${randomUUID()}-${safeName(filename)}`;

  if (driver === "blob") {
    const { put } = await import("@vercel/blob");
    const result = await put(key, data, {
      access: "public",
      token: process.env.BLOB_READ_WRITE_TOKEN,
      contentType: undefined,
    });
    /*
     * ffmpeg needs a real path, so a working copy goes to the writable
     * temp directory. The durable copy is the blob.
     */
    const tmp = join("/tmp", `ml-${randomUUID()}-${safeName(filename)}`);
    await writeFile(tmp, data);
    return { key: result.url, driver, bytes: data.byteLength, localPath: tmp };
  }

  const path = join(MEDIA_ROOT, key);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data);
  return { key, driver, bytes: data.byteLength, localPath: path };
}

/** A path ffmpeg can read, fetching from blob storage when necessary. */
export async function localPathFor(key: string, driver: StorageDriver): Promise<string> {
  if (driver === "local") return join(MEDIA_ROOT, key);

  const tmp = join("/tmp", `ml-${randomUUID()}`);
  const response = await fetch(key);
  if (!response.ok) throw new Error(`Could not fetch ${key}: ${response.status}`);
  await writeFile(tmp, Buffer.from(await response.arrayBuffer()));
  return tmp;
}

/** The address a browser can load the file from. */
export function publicUrlFor(key: string, driver: StorageDriver): string {
  return driver === "blob" ? key : `/api/media/${encodeURIComponent(key)}`;
}

export async function readStored(key: string, driver: StorageDriver): Promise<Buffer> {
  if (driver === "blob") {
    const response = await fetch(key);
    if (!response.ok) throw new Error(`Could not fetch ${key}: ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  }
  /* Resolved and checked, so a crafted key cannot escape the media root. */
  const path = resolve(join(MEDIA_ROOT, key));
  if (!path.startsWith(MEDIA_ROOT)) throw new Error("Refused: that path is outside the media directory.");
  return readFile(/* turbopackIgnore: true */ path);
}

export async function sizeOf(key: string, driver: StorageDriver): Promise<number | undefined> {
  if (driver === "blob") return undefined;
  try {
    return (await stat(/* turbopackIgnore: true */ join(MEDIA_ROOT, key))).size;
  } catch {
    return undefined;
  }
}

export async function removeStored(key: string, driver: StorageDriver): Promise<void> {
  if (driver === "blob") {
    const { del } = await import("@vercel/blob");
    await del(key, { token: process.env.BLOB_READ_WRITE_TOKEN });
    return;
  }
  const path = resolve(join(MEDIA_ROOT, key));
  if (!path.startsWith(MEDIA_ROOT)) return;
  await unlink(path).catch(() => undefined);
}

/** A scratch directory for one render. */
export async function scratchDir(): Promise<string> {
  const dir = join("/tmp", `ml-render-${randomUUID()}`);
  await mkdir(dir, { recursive: true });
  return dir;
}
