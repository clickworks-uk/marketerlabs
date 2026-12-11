import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { brandProfiles, memberships, organisations, services, users } from "@/lib/db/schema";

/**
 * Session and organisation resolution.
 *
 * Authentication is not part of this module's remit, so the current
 * organisation is resolved from the database rather than from a signed-in
 * session. Everything downstream takes `organisationId` and `userId` as
 * arguments, so dropping in a real identity provider is a change to this file
 * alone — no query, route or screen needs to move.
 */

export interface Session {
  organisationId: string;
  organisationName: string;
  organisationKind: "direct" | "agency" | "client";
  userId: string;
  userName: string;
  userEmail: string;
  role: string;
  capabilities: string[];
}

/** Capabilities that gate anything with an outside-world or financial effect. */
export const CAPABILITIES = {
  purchaseData: "data.purchase",
  exportData: "data.export",
  sendOutbound: "outbound.send",
  launchCampaign: "outbound.launch",
  approveReplies: "inbox.approve_replies",
  quotePricing: "pricing.quote",
  clearCompliance: "compliance.clear",
  manageIntegrations: "integrations.manage",
  eraseData: "privacy.erase",
  /*
   * Forecast weights and revenue targets are gated because they change the
   * number someone presents to their board, not because they touch anything
   * outside the platform. A weight typed in by hand is an assertion about the
   * business, and it should be clear whose assertion it was.
   */
  manageForecast: "revenue.manage_forecast",
} as const;

const ROLE_CAPABILITIES: Record<string, string[]> = {
  owner: Object.values(CAPABILITIES),
  admin: Object.values(CAPABILITIES),
  manager: [
    CAPABILITIES.purchaseData,
    CAPABILITIES.exportData,
    CAPABILITIES.sendOutbound,
    CAPABILITIES.launchCampaign,
    CAPABILITIES.approveReplies,
    CAPABILITIES.manageForecast,
  ],
  member: [CAPABILITIES.sendOutbound, CAPABILITIES.approveReplies],
  viewer: [],
};

export async function currentSession(): Promise<Session | undefined> {
  const db = await getDb();
  const rows = await db
    .select({
      organisationId: organisations.id,
      organisationName: organisations.name,
      organisationKind: organisations.kind,
      userId: users.id,
      userName: users.name,
      userEmail: users.email,
      role: memberships.role,
      capabilities: memberships.capabilities,
    })
    .from(memberships)
    .innerJoin(organisations, eq(memberships.organisationId, organisations.id))
    .innerJoin(users, eq(memberships.userId, users.id))
    .limit(1);

  const row = rows[0];
  if (!row) return undefined;

  return {
    ...row,
    capabilities: [...new Set([...(ROLE_CAPABILITIES[row.role] ?? []), ...row.capabilities])],
  };
}

/** Throws rather than returning undefined, for routes that cannot proceed. */
export async function requireSession(): Promise<Session> {
  const session = await currentSession();
  if (!session) {
    throw new Error("No organisation is set up. Run `npm run db:seed` to create one.");
  }
  return session;
}

export function can(session: Session, capability: string): boolean {
  return session.capabilities.includes(capability);
}

/** The brand profile and services every AI feature is grounded in. */
export async function brandContext(organisationId: string) {
  const db = await getDb();
  const [profileRows, serviceRows] = await Promise.all([
    db.select().from(brandProfiles).where(eq(brandProfiles.organisationId, organisationId)).limit(1),
    db
      .select()
      .from(services)
      .where(and(eq(services.organisationId, organisationId), eq(services.isActive, true))),
  ]);

  return { profile: profileRows[0], services: serviceRows };
}
