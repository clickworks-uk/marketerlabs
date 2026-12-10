/** Shared HTTP helper for provider adapters. */

export class ProviderHttpError extends Error {
  constructor(
    readonly provider: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(`${provider} responded ${status}: ${body.slice(0, 300)}`);
    this.name = "ProviderHttpError";
  }
}

export interface ProviderFetchOptions {
  method?: "GET" | "POST" | "PUT";
  headers?: Record<string, string>;
  body?: unknown;
  /** Abort after this many milliseconds. Providers are not allowed to hang. */
  timeoutMs?: number;
}

/**
 * Calls a provider API. Deliberately does not retry on 4xx: a rejected
 * request is a configuration or quota problem the user needs to see, not
 * something to paper over with another billable attempt.
 */
export async function providerFetch<T>(
  provider: string,
  url: string,
  options: ProviderFetchOptions = {},
): Promise<T> {
  const { method = "GET", headers = {}, body, timeoutMs = 20_000 } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method,
      headers: {
        accept: "application/json",
        ...(body ? { "content-type": "application/json" } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
      cache: "no-store",
    });

    const text = await response.text();
    if (!response.ok) {
      throw new ProviderHttpError(provider, response.status, text);
    }
    return (text ? JSON.parse(text) : {}) as T;
  } catch (error) {
    if (error instanceof ProviderHttpError) throw error;
    if (error instanceof Error && error.name === "AbortError") {
      throw new ProviderHttpError(provider, 408, `Request timed out after ${timeoutMs}ms`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** Reads a nested value defensively — provider payloads change shape. */
export function pick(source: unknown, ...paths: string[]): unknown {
  for (const path of paths) {
    let cursor: unknown = source;
    for (const key of path.split(".")) {
      if (cursor && typeof cursor === "object" && key in (cursor as Record<string, unknown>)) {
        cursor = (cursor as Record<string, unknown>)[key];
      } else {
        cursor = undefined;
        break;
      }
    }
    if (cursor !== undefined && cursor !== null && cursor !== "") return cursor;
  }
  return undefined;
}

export function asString(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number") return String(value);
  return undefined;
}

export function asNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value.replace(/[^0-9.-]/g, ""));
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

export function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((v) => asString(v) ?? asString(pick(v, "name", "uid", "value"))).filter((v): v is string => Boolean(v));
  }
  const single = asString(value);
  return single ? [single] : [];
}
