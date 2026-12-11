/**
 * Runtime configuration. Everything here degrades: with no environment at all
 * the platform runs locally against an embedded Postgres and uses deterministic
 * engines instead of a model, labelling itself as such in the UI.
 */

function env(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim() !== "" ? value.trim() : undefined;
}

export const config = {
  databaseUrl: env("DATABASE_URL"),
  /** Directory for the embedded Postgres used when DATABASE_URL is unset. */
  embeddedDbPath: env("MARKETERLABS_PGLITE_PATH") ?? "./data/pglite",
  /**
   * True on a host with no writable project directory. The embedded database
   * then runs in memory, built from the migrations at first use, and the
   * banner says plainly that nothing entered will survive a restart.
   */
  ephemeralDatabase: !env("DATABASE_URL") && Boolean(env("VERCEL") ?? env("MARKETERLABS_EPHEMERAL_DB")),

  ai: {
    gatewayApiKey: env("AI_GATEWAY_API_KEY") ?? env("VERCEL_OIDC_TOKEN"),
    model: env("MARKETERLABS_MODEL") ?? "anthropic/claude-sonnet-5-5",
    fastModel: env("MARKETERLABS_MODEL_FAST") ?? "anthropic/claude-haiku-5-5",
  },

  /**
   * Outbound sending is off unless explicitly enabled. Until then the engine
   * schedules, renders, records and reports everything, but hands nothing to a
   * sending provider — so a half-configured install cannot mail real people.
   */
  liveSending: env("MARKETERLABS_LIVE_SENDING") === "1",

  appUrl: env("MARKETERLABS_APP_URL") ?? env("NEXT_PUBLIC_VERCEL_URL") ?? "http://localhost:3000",

  providers: {
    apollo: env("APOLLO_API_KEY"),
    clay: env("CLAY_API_KEY"),
    lusha: env("LUSHA_API_KEY"),
    zoominfoUsername: env("ZOOMINFO_USERNAME"),
    zoominfoPassword: env("ZOOMINFO_PASSWORD"),
    crunchbase: env("CRUNCHBASE_API_KEY"),
    zerobounce: env("ZEROBOUNCE_API_KEY"),
    neverbounce: env("NEVERBOUNCE_API_KEY"),
    resend: env("RESEND_API_KEY"),
    sendgrid: env("SENDGRID_API_KEY"),
    googleClientId: env("GOOGLE_CLIENT_ID"),
    microsoftClientId: env("MICROSOFT_CLIENT_ID"),
  },
} as const;

/** True when a model is reachable. Drives the "AI" vs "rules" badge in the UI. */
export const aiEnabled = Boolean(config.ai.gatewayApiKey);

export const usingEmbeddedDatabase = !config.databaseUrl;
export const usingEphemeralDatabase = config.ephemeralDatabase;
