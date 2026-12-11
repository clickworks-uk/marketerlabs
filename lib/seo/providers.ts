import type { InferSelectModel } from "drizzle-orm";
import type { providerConnections } from "@/lib/db/schema";

type ProviderConnection = InferSelectModel<typeof providerConnections>;

/**
 * Keyword and ranking data providers.
 *
 * Deliberately an empty registry with a real contract. Search volume,
 * difficulty, rank and backlinks are products that companies spend a great
 * deal collecting, and they are sold under licences. There is no honest way
 * to derive them from a crawl, and scraping a search results page to
 * reconstruct them would breach the terms of every search engine and
 * reproduce exactly the "scrape and replicate a commercial database" that
 * this product does not do.
 *
 * So the registry starts empty. Connecting a provider is a commercial step
 * the user takes, and until they do, every screen that would show these
 * figures says so rather than showing a zero or an estimate.
 */

export interface KeywordMetrics {
  term: string;
  market: string;
  searchVolume?: number;
  difficulty?: number;
  costPerClick?: number;
}

export interface RankObservation {
  term: string;
  market: string;
  /** Undefined means "not found in the range checked", never position zero. */
  position?: number;
  url?: string;
  device: "desktop" | "mobile";
  checkedOn: Date;
}

export interface KeywordProvider {
  readonly name: string;
  /** What the licence lets the customer do with what comes back. */
  readonly usageNote: string;
  metricsFor(terms: string[], market: string): Promise<KeywordMetrics[]>;
  ranksFor?(terms: string[], market: string, site: string): Promise<RankObservation[]>;
}

/**
 * Providers with an adapter written. None yet, and the empty list is the
 * honest state rather than a gap to paper over.
 *
 * To add one: implement KeywordProvider against the licensed API, register it
 * here, and connect it on the Integrations screen. The screens need no
 * changes, because they already handle the absence of data as a first-class
 * case rather than as an error.
 */
const ADAPTERS: Record<string, (connection: ProviderConnection) => KeywordProvider> = {};

export const SUPPORTED_KEYWORD_PROVIDERS = Object.keys(ADAPTERS);

export function keywordProviderFor(connection: ProviderConnection): KeywordProvider | undefined {
  const build = ADAPTERS[connection.provider];
  return build ? build(connection) : undefined;
}

/** Why a figure is missing, in words a user can act on. */
export function noProviderExplanation(what: string): string {
  return (
    `${what} comes from a licensed data provider, and none is connected. ` +
    `It is not something that can be worked out from your own site, and an estimate would be a guess with a decimal point on it. ` +
    `Connect a provider on the Integrations screen and these figures will fill in.`
  );
}
