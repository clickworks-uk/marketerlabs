import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { providerConnections } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { providersFor } from "@/lib/providers/registry";
import { Badge, Card, CardHeader, Notice, PageHeader, Stat, TableWrap, Td, Th } from "@/components/ui";
import { formatNumber, humanise } from "@/lib/format";
import { aiEnabled, config, usingEmbeddedDatabase } from "@/lib/config";

export default async function IntegrationsPage() {
  const session = await requireSession();
  const db = await getDb();

  const [connections] = await Promise.all([
    db.select().from(providerConnections).where(eq(providerConnections.organisationId, session.organisationId)),
  ]);

  const registry = providersFor(session.organisationId);
  const providers = registry.listStatus();
  const dataProviders = providers.filter((p) => p.category === "data");
  const verificationProviders = providers.filter((p) => p.category === "verification");
  const configured = providers.filter((p) => p.configured);

  const sendingProviders = [
    { id: "google", name: "Google Workspace (Gmail)", credentials: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"], configured: Boolean(config.providers.googleClientId) },
    { id: "microsoft", name: "Microsoft 365 (Outlook)", credentials: ["MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET"], configured: Boolean(config.providers.microsoftClientId) },
    { id: "resend", name: "Resend", credentials: ["RESEND_API_KEY"], configured: Boolean(config.providers.resend) },
    { id: "sendgrid", name: "SendGrid", credentials: ["SENDGRID_API_KEY"], configured: Boolean(config.providers.sendgrid) },
  ];

  return (
    <>
      <PageHeader
        eyebrow="Settings"
        title="Integrations"
        description="Which providers are connected, what each can do, and the licence terms attached to the data they return."
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Providers connected" value={`${formatNumber(configured.length)} of ${formatNumber(providers.length)}`} />
        <Stat
          label="Prospect discovery"
          value={registry.hasExternalDataProvider() ? "Live" : "Own records only"}
          tone={registry.hasExternalDataProvider() ? "positive" : "caution"}
        />
        <Stat label="AI" value={aiEnabled ? "Connected" : "Rules only"} tone={aiEnabled ? "positive" : "neutral"} />
        <Stat label="Sending" value={config.liveSending ? "Live" : "Rehearsal"} tone={config.liveSending ? "positive" : "caution"} />
      </div>

      {!registry.hasExternalDataProvider() && (
        <div className="mb-4">
          <Notice tone="info" title="No licensed data provider is connected">
            Lead Finder can only search records you already hold. Connect one of the providers below with its API
            credentials to discover businesses you have never seen. This platform does not attempt to build or mirror a
            contact database of its own — it uses licensed providers through their authorised APIs, and records the
            terms that travel with each field.
          </Notice>
        </div>
      )}

      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader
            title="B2B data providers"
            description="Discovery and enrichment. Results from every connected provider are merged and de-duplicated, with the cheapest source consulted first."
          />
          <TableWrap>
            <thead>
              <tr>
                <Th>Provider</Th>
                <Th>Status</Th>
                <Th>Can do</Th>
                <Th>Credentials</Th>
                <Th>Licence terms</Th>
              </tr>
            </thead>
            <tbody>
              {dataProviders.map((provider) => (
                <tr key={provider.id} className="align-top">
                  <Td>
                    <div className="font-medium">{provider.name}</div>
                    <div className="mt-0.5 max-w-[42ch] text-[11.5px] leading-snug text-muted">{provider.description}</div>
                  </Td>
                  <Td>
                    <Badge tone={provider.configured ? "positive" : "neutral"}>
                      {provider.configured ? "connected" : "not configured"}
                    </Badge>
                  </Td>
                  <Td>
                    <div className="flex flex-wrap gap-1">
                      {Object.entries(provider.capabilities)
                        .filter(([, able]) => able)
                        .map(([capability]) => (
                          <Badge key={capability} tone="neutral">
                            {humanise(capability.replace(/([A-Z])/g, " $1").toLowerCase())}
                          </Badge>
                        ))}
                    </div>
                  </Td>
                  <Td>
                    {provider.requiredCredentials.length ? (
                      <ul className="flex flex-col gap-0.5">
                        {provider.requiredCredentials.map((credential) => (
                          <li key={credential} className="font-mono text-[11px] text-muted">
                            {credential}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span className="text-[11.5px] text-faint">none needed</span>
                    )}
                  </Td>
                  <Td className="max-w-[300px]">
                    {provider.usageRestrictions ? (
                      <>
                        <div className="flex flex-wrap gap-1">
                          <Badge tone={provider.usageRestrictions.exportable ? "positive" : "caution"}>
                            {provider.usageRestrictions.exportable ? "exportable" : "not exportable"}
                          </Badge>
                          <Badge tone={provider.usageRestrictions.allowedForOutreach ? "positive" : "critical"}>
                            {provider.usageRestrictions.allowedForOutreach ? "may be used for outreach" : "not for outreach"}
                          </Badge>
                          {provider.usageRestrictions.refreshAfterDays ? (
                            <Badge tone="neutral">refresh after {provider.usageRestrictions.refreshAfterDays}d</Badge>
                          ) : null}
                        </div>
                        {provider.usageRestrictions.notes ? (
                          <p className="mt-1 text-[11px] leading-snug text-muted">{provider.usageRestrictions.notes}</p>
                        ) : null}
                      </>
                    ) : null}
                  </Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        </Card>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader
              title="Email verification"
              description="Local syntax and policy checks run first and cost nothing. A paid mailbox check only runs on addresses they cannot settle."
            />
            <ul className="flex flex-col gap-2">
              {verificationProviders.map((provider) => (
                <li key={provider.id} className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-sunken p-2.5">
                  <div>
                    <span className="text-[12.5px] font-medium">{provider.name}</span>
                    {provider.requiredCredentials.length ? (
                      <div className="font-mono text-[11px] text-faint">{provider.requiredCredentials.join(", ")}</div>
                    ) : (
                      <div className="text-[11px] text-faint">built in, always available</div>
                    )}
                  </div>
                  <Badge tone={provider.configured ? "positive" : "neutral"}>
                    {provider.configured ? "connected" : "not configured"}
                  </Badge>
                </li>
              ))}
            </ul>
          </Card>

          <Card>
            <CardHeader
              title="Sending providers"
              description="Live sending is off unless MARKETERLABS_LIVE_SENDING is set, whatever is connected here."
            />
            <ul className="flex flex-col gap-2">
              {sendingProviders.map((provider) => (
                <li key={provider.id} className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-sunken p-2.5">
                  <div>
                    <span className="text-[12.5px] font-medium">{provider.name}</span>
                    <div className="font-mono text-[11px] text-faint">{provider.credentials.join(", ")}</div>
                  </div>
                  <Badge tone={provider.configured ? "positive" : "neutral"}>
                    {provider.configured ? "credentials present" : "not configured"}
                  </Badge>
                </li>
              ))}
            </ul>
          </Card>
        </div>

        <Card>
          <CardHeader title="Platform" />
          <TableWrap>
            <thead>
              <tr>
                <Th>Component</Th>
                <Th>State</Th>
                <Th>What it means</Th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <Td className="font-medium">Database</Td>
                <Td>
                  <Badge tone={usingEmbeddedDatabase ? "caution" : "positive"}>
                    {usingEmbeddedDatabase ? "embedded" : "hosted Postgres"}
                  </Badge>
                </Td>
                <Td className="text-[12px] text-muted">
                  {usingEmbeddedDatabase
                    ? "Running on PGlite at ./data/pglite. That is real Postgres compiled to WebAssembly, so the same schema and SQL run against a hosted database — set DATABASE_URL and run the migrations."
                    : "Connected to the database at DATABASE_URL."}
                </Td>
              </tr>
              <tr>
                <Td className="font-medium">AI</Td>
                <Td>
                  <Badge tone={aiEnabled ? "positive" : "neutral"}>{aiEnabled ? "model connected" : "rule engines"}</Badge>
                </Td>
                <Td className="text-[12px] text-muted">
                  {aiEnabled
                    ? `Using ${config.ai.model} through the Vercel AI Gateway. Every result is still labelled with which engine produced it.`
                    : "No AI_GATEWAY_API_KEY is set. Natural-language search, scoring, research, outreach and reply classification all run on their rule engines and are labelled “Rules” wherever they appear."}
                </Td>
              </tr>
              <tr>
                <Td className="font-medium">Outbound sending</Td>
                <Td>
                  <Badge tone={config.liveSending ? "positive" : "caution"}>
                    {config.liveSending ? "live" : "rehearsal"}
                  </Badge>
                </Td>
                <Td className="text-[12px] text-muted">
                  {config.liveSending
                    ? "Messages are handed to the configured sending provider."
                    : "Everything is scheduled, rendered, counted and recorded, but no message is transmitted. This is the default so a half-configured installation cannot mail real people."}
                </Td>
              </tr>
            </tbody>
          </TableWrap>
        </Card>

        {connections.length > 0 && (
          <Card>
            <CardHeader title="Recorded connections" description="What this organisation has set up, and when it was last checked." />
            <ul className="flex flex-wrap gap-1.5">
              {connections.map((connection) => (
                <li key={connection.id}>
                  <Badge tone={connection.status === "connected" ? "positive" : connection.status === "error" ? "critical" : "neutral"}>
                    {connection.provider} ({connection.category}) — {humanise(connection.status)}
                  </Badge>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </>
  );
}
