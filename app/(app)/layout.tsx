import { and, count, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { agentActions, threads } from "@/lib/db/schema";
import { balanceFor } from "@/lib/credits";
import { currentSession } from "@/lib/services/session";
import { Sidebar } from "@/components/nav";
import { Notice } from "@/components/ui";
import { aiEnabled, config, usingEmbeddedDatabase, usingEphemeralDatabase } from "@/lib/config";

// Every screen here reads live, per-organisation data, so nothing is cacheable.
export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await currentSession();

  if (!session) {
    return (
      <main className="mx-auto max-w-[70ch] px-4 py-16">
        <h1 className="font-display text-[26px] font-semibold">Marketer Labs is not set up yet</h1>
        <p className="mt-3 text-[14px] leading-relaxed text-muted">
          No organisation exists in the database. Create one and seed a working configuration with:
        </p>
        <pre className="mt-4 overflow-x-auto rounded-panel border border-line bg-raised p-4 font-mono text-[12.5px]">
          npm run db:migrate{"\n"}npm run db:seed
        </pre>
      </main>
    );
  }

  const db = await getDb();
  const [balance, pending, unread] = await Promise.all([
    balanceFor(session.organisationId),
    db
      .select({ total: count() })
      .from(agentActions)
      .where(
        and(
          eq(agentActions.organisationId, session.organisationId),
          inArray(agentActions.state, ["proposed", "requires_authorisation"]),
        ),
      ),
    db
      .select({ total: count() })
      .from(threads)
      .where(and(eq(threads.organisationId, session.organisationId), eq(threads.hasUnread, true))),
  ]);

  return (
    <div className="flex min-h-full flex-col lg:flex-row">
      <Sidebar
        organisationName={session.organisationName}
        userName={session.userName}
        credits={balance.balance - balance.reserved}
        pendingActions={Number(pending[0]?.total ?? 0)}
        unreadReplies={Number(unread[0]?.total ?? 0)}
      />

      <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
        <div className="mx-auto max-w-[1180px]">
          {/* Two facts a user must never have to guess at. */}
          {(!config.liveSending || usingEmbeddedDatabase || usingEphemeralDatabase || !aiEnabled) && (
            <div className="mb-5 flex flex-col gap-2">
              {!config.liveSending && (
                <Notice tone="caution" title="Rehearsal mode: no email leaves this installation">
                  Campaigns schedule, render, record and report exactly as they would live, but nothing is handed to a
                  sending provider. Set <code className="font-mono text-[12px]">MARKETERLABS_LIVE_SENDING=1</code> and
                  connect a mailbox to send for real.
                </Notice>
              )}
              {usingEphemeralDatabase && (
                <Notice tone="caution" title="This is a preview: anything you enter will be lost">
                  There is no database attached, so the app is running on an in-memory copy that is rebuilt from
                  the migrations and sample data every time the server starts. Everything works and nothing
                  persists. Set <code className="font-mono text-[12px]">DATABASE_URL</code> to a Postgres
                  connection string and this becomes a real installation with no other change.
                </Notice>
              )}
              {usingEmbeddedDatabase && !usingEphemeralDatabase && (
                <Notice tone="info" title="Running on the embedded database">
                  Data is stored in <code className="font-mono text-[12px]">./data/pglite</code>. It is real Postgres,
                  so moving to a hosted database is a connection string — set{" "}
                  <code className="font-mono text-[12px]">DATABASE_URL</code> and run the migrations.
                </Notice>
              )}
              {!aiEnabled && (
                <Notice tone="neutral" title="No model configured, so the rule engines are in use">
                  Natural-language search, scoring, research, outreach and reply classification all work without a
                  model and are labelled <strong>Rules</strong> where they appear. Set{" "}
                  <code className="font-mono text-[12px]">AI_GATEWAY_API_KEY</code> for the AI paths.
                </Notice>
              )}
            </div>
          )}
          {children}
        </div>
      </main>
    </div>
  );
}
