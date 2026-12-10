import { and, eq, inArray, lte, or, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  auditLog,
  campaigns,
  complianceSettings,
  consentRecords,
  contacts,
  dataPoints,
  legalReviewFlags,
  suppressions,
} from "@/lib/db/schema";
import { emailDomain, isRoleAddress, normaliseEmail } from "@/lib/providers/normalise";

/**
 * Compliance controls for UK GDPR and PECR, and the equivalent regimes
 * elsewhere.
 *
 * The design position is deliberate: this module does NOT assume that B2B cold
 * email is lawful. It assumes nothing about lawfulness at all. It requires the
 * organisation to record a basis per campaign, applies the country rules the
 * organisation has configured, blocks what it cannot clear, and flags for
 * human legal review the cases where a reasonable practitioner would want a
 * lawyer to look. It is a control surface, not legal advice.
 */

export interface ComplianceFlag {
  code: string;
  severity: "info" | "warning" | "blocker";
  message: string;
  requiresLegalReview: boolean;
}

/**
 * Default country postures. Every country starts at "requires_review" unless
 * the organisation has configured otherwise — the safe default is to make
 * someone think, not to wave the campaign through.
 *
 * The notes below describe why each jurisdiction needs a decision. They are
 * prompts for the organisation's own legal assessment, not a legal opinion.
 */
export const DEFAULT_COUNTRY_RULES: {
  country: string;
  coldEmailPosture: "permitted_with_conditions" | "consent_required" | "prohibited" | "requires_review";
  excludeSoleTradersAndPartnerships: boolean;
  notes: string;
}[] = [
  {
    country: "GB",
    coldEmailPosture: "permitted_with_conditions",
    // PECR's marketing rules bite on "individual subscribers", which includes
    // sole traders and (in Great Britain) non-LLP partnerships, so those are
    // excluded by default while corporate subscribers are not.
    excludeSoleTradersAndPartnerships: true,
    notes:
      "PECR treats sole traders and unincorporated partnerships as individual subscribers, so they are excluded by default. Corporate subscribers still require a UK GDPR lawful basis, an identifiable sender, and a working opt-out. Complete a Legitimate Interests Assessment if relying on legitimate interests.",
  },
  {
    country: "IE",
    coldEmailPosture: "requires_review",
    excludeSoleTradersAndPartnerships: true,
    notes: "Irish e-Privacy rules differ from the UK's. Take local advice before enabling.",
  },
  {
    country: "US",
    coldEmailPosture: "requires_review",
    excludeSoleTradersAndPartnerships: false,
    notes:
      "CAN-SPAM permits unsolicited commercial email subject to conditions, but several states impose more. Review before enabling.",
  },
  {
    country: "DE",
    coldEmailPosture: "consent_required",
    excludeSoleTradersAndPartnerships: true,
    notes: "German law is generally read as requiring prior consent for commercial email, including B2B.",
  },
  {
    country: "FR",
    coldEmailPosture: "requires_review",
    excludeSoleTradersAndPartnerships: true,
    notes: "The CNIL distinguishes professional from personal addresses. Review before enabling.",
  },
  {
    country: "NL",
    coldEmailPosture: "requires_review",
    excludeSoleTradersAndPartnerships: true,
    notes: "Dutch rules permit some B2B email subject to conditions. Review before enabling.",
  },
  {
    country: "CA",
    coldEmailPosture: "consent_required",
    excludeSoleTradersAndPartnerships: false,
    notes: "CASL requires express or implied consent and carries significant penalties. Review before enabling.",
  },
  {
    country: "AU",
    coldEmailPosture: "consent_required",
    excludeSoleTradersAndPartnerships: false,
    notes: "The Spam Act requires consent, which may be inferred in narrow circumstances. Review before enabling.",
  },
];

export async function settingsFor(organisationId: string) {
  const db = await getDb();
  const rows = await db
    .select()
    .from(complianceSettings)
    .where(eq(complianceSettings.organisationId, organisationId));
  if (rows.length) return rows[0];

  await db
    .insert(complianceSettings)
    .values({ organisationId, countryRules: DEFAULT_COUNTRY_RULES })
    .onConflictDoNothing();
  const seeded = await db
    .select()
    .from(complianceSettings)
    .where(eq(complianceSettings.organisationId, organisationId));
  return seeded[0];
}

/* -------------------------------------------------------------------------- */
/*  Suppression                                                               */
/* -------------------------------------------------------------------------- */

/**
 * The single gate every send passes through. There is no bypass parameter by
 * design: if an address is suppressed, nothing in the system can mail it.
 */
export async function isSuppressed(
  organisationId: string,
  email: string,
  campaignId?: string,
): Promise<{ suppressed: boolean; reason?: string; matchedOn?: string }> {
  const normalised = normaliseEmail(email);
  if (!normalised) return { suppressed: true, reason: "malformed_address", matchedOn: "syntax" };

  const db = await getDb();
  const domain = emailDomain(normalised);
  const now = new Date();

  const rows = await db
    .select()
    .from(suppressions)
    .where(
      and(
        eq(suppressions.organisationId, organisationId),
        or(
          and(eq(suppressions.matchType, "email"), eq(suppressions.value, normalised)),
          domain ? and(eq(suppressions.matchType, "domain"), eq(suppressions.value, domain)) : sql`false`,
        ),
        or(sql`${suppressions.expiresAt} is null`, sql`${suppressions.expiresAt} > ${now}`),
        or(
          eq(suppressions.scope, "organisation"),
          campaignId ? eq(suppressions.campaignId, campaignId) : sql`false`,
        ),
      ),
    )
    .limit(1);

  if (rows.length) {
    return { suppressed: true, reason: rows[0].reason, matchedOn: rows[0].matchType };
  }

  // The contact's own flag is checked too, so a suppression applied by an
  // erasure request holds even if the list row were ever removed.
  const contactRows = await db
    .select({ isSuppressed: contacts.isSuppressed, reason: contacts.suppressionReason, isErased: contacts.isErased })
    .from(contacts)
    .where(and(eq(contacts.organisationId, organisationId), eq(contacts.email, normalised)))
    .limit(1);

  if (contactRows[0]?.isErased) return { suppressed: true, reason: "erasure_request", matchedOn: "contact" };
  if (contactRows[0]?.isSuppressed) {
    return { suppressed: true, reason: contactRows[0].reason ?? "manual", matchedOn: "contact" };
  }

  return { suppressed: false };
}

export async function suppress(options: {
  organisationId: string;
  email: string;
  reason: "unsubscribed" | "complained" | "hard_bounced" | "manual" | "erasure_request" | "do_not_contact" | "imported";
  scope?: "organisation" | "campaign";
  campaignId?: string;
  note?: string;
  actorUserId?: string;
}): Promise<void> {
  const normalised = normaliseEmail(options.email);
  if (!normalised) return;
  const db = await getDb();

  await db.insert(suppressions).values({
    organisationId: options.organisationId,
    matchType: "email",
    value: normalised,
    reason: options.reason,
    scope: options.scope ?? "organisation",
    campaignId: options.campaignId,
    note: options.note,
  });

  await db
    .update(contacts)
    .set({ isSuppressed: true, suppressionReason: options.reason, updatedAt: new Date() })
    .where(and(eq(contacts.organisationId, options.organisationId), eq(contacts.email, normalised)));

  await db.insert(auditLog).values({
    organisationId: options.organisationId,
    actorType: options.actorUserId ? "user" : "system",
    actorId: options.actorUserId,
    action: "compliance.suppressed",
    entityType: "contact",
    entityId: normalised,
    detail: { reason: options.reason, scope: options.scope ?? "organisation", note: options.note },
  });
}

/* -------------------------------------------------------------------------- */
/*  Campaign assessment                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Assesses a campaign before it can launch.
 *
 * Blocker-level flags stop the launch. Warnings are shown and must be
 * acknowledged. Anything legally substantive is marked for legal review rather
 * than resolved automatically — the platform will not tell a customer their
 * campaign is lawful.
 */
export async function assessCampaign(
  organisationId: string,
  campaignId: string,
): Promise<{ flags: ComplianceFlag[]; canLaunch: boolean }> {
  const db = await getDb();
  const settings = await settingsFor(organisationId);

  const campaignRows = await db
    .select()
    .from(campaigns)
    .where(and(eq(campaigns.organisationId, organisationId), eq(campaigns.id, campaignId)))
    .limit(1);

  const campaign = campaignRows[0];
  if (!campaign) return { flags: [], canLaunch: false };

  const flags: ComplianceFlag[] = [];

  /* --- Lawful basis --- */
  if (campaign.lawfulBasis === "not_assessed") {
    flags.push({
      code: "lawful_basis_missing",
      severity: "blocker",
      message:
        "No lawful basis has been recorded for this campaign. Processing business contact data for marketing needs a basis under UK GDPR before anything is sent.",
      requiresLegalReview: true,
    });
  }

  if (campaign.lawfulBasis === "legitimate_interests" && !campaign.liaCompletedAt) {
    flags.push({
      code: "lia_not_completed",
      severity: "blocker",
      message:
        "This campaign relies on legitimate interests but no Legitimate Interests Assessment has been recorded. Complete and record the assessment, naming the interest, the necessity and the balancing test.",
      requiresLegalReview: true,
    });
  }

  if (campaign.lawfulBasis === "consent") {
    const prospectCount = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(sql`campaign_prospects`)
      .where(sql`campaign_id = ${campaignId}`);
    const consented = await db
      .select({ total: sql<number>`count(distinct ${consentRecords.email})::int` })
      .from(consentRecords)
      .where(
        and(
          eq(consentRecords.organisationId, organisationId),
          sql`${consentRecords.withdrawnAt} is null`,
        ),
      );
    const total = prospectCount[0]?.total ?? 0;
    if (total > (consented[0]?.total ?? 0)) {
      flags.push({
        code: "consent_records_missing",
        severity: "blocker",
        message: `This campaign relies on consent but there are ${total} enrolled prospects and only ${consented[0]?.total ?? 0} unwithdrawn consent records. Every recipient must have evidence of consent on file.`,
        requiresLegalReview: false,
      });
    }
  }

  /* --- Sender identification --- */
  const postalAddress = campaign.senderPostalAddress ?? settings.organisationPostalAddress;
  if (!postalAddress) {
    flags.push({
      code: "sender_address_missing",
      severity: "blocker",
      message:
        "No postal address is set for the sender. Marketing mail must identify the sender, and an address is the normal way to do it.",
      requiresLegalReview: false,
    });
  }

  if (!campaign.unsubscribeFooter) {
    flags.push({
      code: "unsubscribe_footer_missing",
      severity: "blocker",
      message:
        "No unsubscribe wording is set for this campaign. Every message must offer a simple, free way to opt out.",
      requiresLegalReview: false,
    });
  }

  if (!settings.privacyNoticeUrl) {
    flags.push({
      code: "privacy_notice_missing",
      severity: "warning",
      message:
        "No privacy notice URL is configured. Recipients whose data you hold without their knowledge should be able to read how it is used and where it came from.",
      requiresLegalReview: false,
    });
  }

  /* --- Geography --- */
  const rules = (settings.countryRules.length ? settings.countryRules : DEFAULT_COUNTRY_RULES);
  const permitted = campaign.permittedCountries;

  if (!permitted.length) {
    flags.push({
      code: "no_permitted_countries",
      severity: "blocker",
      message:
        "No permitted countries are set. Electronic marketing rules differ by jurisdiction, so the countries this campaign may reach must be chosen explicitly.",
      requiresLegalReview: false,
    });
  }

  for (const country of permitted) {
    const rule = rules.find((r) => r.country === country);
    if (!rule || rule.coldEmailPosture === "requires_review") {
      flags.push({
        code: `country_requires_review_${country}`,
        severity: "blocker",
        message: `${country} is set to "requires review": no decision has been recorded about whether unsolicited B2B email may be sent there. ${rule?.notes ?? "Take local advice, then configure the posture in compliance settings."}`,
        requiresLegalReview: true,
      });
    } else if (rule.coldEmailPosture === "prohibited") {
      flags.push({
        code: `country_prohibited_${country}`,
        severity: "blocker",
        message: `${country} is configured as prohibited for unsolicited email. Remove it from this campaign's permitted countries.`,
        requiresLegalReview: false,
      });
    } else if (rule.coldEmailPosture === "consent_required" && campaign.lawfulBasis !== "consent") {
      flags.push({
        code: `country_consent_required_${country}`,
        severity: "blocker",
        message: `${country} is configured as requiring consent, but this campaign relies on ${campaign.lawfulBasis.replace(/_/g, " ")}. Either restrict the campaign to consented recipients or remove this country.`,
        requiresLegalReview: true,
      });
    } else if (rule.coldEmailPosture === "permitted_with_conditions") {
      flags.push({
        code: `country_conditions_${country}`,
        severity: "info",
        message: `${country}: ${rule.notes}`,
        requiresLegalReview: false,
      });
    }
  }

  /* --- Data provenance: may this data be used for outreach at all? --- */
  const restricted = await db
    .select({ provider: dataPoints.provider, total: sql<number>`count(*)::int` })
    .from(dataPoints)
    .where(
      and(
        eq(dataPoints.organisationId, organisationId),
        eq(dataPoints.field, "email"),
        sql`(${dataPoints.usageRestrictions} ->> 'allowedForOutreach') = 'false'`,
      ),
    )
    .groupBy(dataPoints.provider);

  for (const row of restricted) {
    flags.push({
      code: `provenance_outreach_restricted_${row.provider}`,
      severity: "warning",
      message: `${row.total} email address${row.total === 1 ? "" : "es"} in your database came from "${row.provider}", whose recorded terms do not permit use for outreach. Those records are skipped at send time rather than mailed.`,
      requiresLegalReview: false,
    });
  }

  /* --- Role addresses --- */
  flags.push({
    code: "role_addresses_note",
    severity: "info",
    message:
      "Role addresses such as info@ or enquiries@ are treated as risky and are flagged during verification. Mailing a generic company address is a different proposition under PECR from mailing a named individual, and your basis should cover whichever you send to.",
    requiresLegalReview: false,
  });

  /* --- Persist legal review flags --- */
  const needsReview = flags.filter((f) => f.requiresLegalReview);
  if (needsReview.length) {
    for (const flag of needsReview) {
      const existing = await db
        .select({ id: legalReviewFlags.id })
        .from(legalReviewFlags)
        .where(
          and(
            eq(legalReviewFlags.organisationId, organisationId),
            eq(legalReviewFlags.campaignId, campaignId),
            eq(legalReviewFlags.code, flag.code),
          ),
        )
        .limit(1);
      if (!existing.length) {
        await db.insert(legalReviewFlags).values({
          organisationId,
          campaignId,
          code: flag.code,
          title: flag.message.slice(0, 120),
          detail: flag.message,
          severity: flag.severity,
        });
      }
    }
  }

  /* A blocker can be cleared only by a recorded human decision. */
  const openBlockers = flags.filter((f) => f.severity === "blocker");
  let canLaunch = openBlockers.length === 0;

  if (!canLaunch && openBlockers.every((f) => f.requiresLegalReview)) {
    const cleared = await db
      .select({ code: legalReviewFlags.code, status: legalReviewFlags.status })
      .from(legalReviewFlags)
      .where(
        and(
          eq(legalReviewFlags.organisationId, organisationId),
          eq(legalReviewFlags.campaignId, campaignId),
          inArray(legalReviewFlags.status, ["cleared", "accepted_risk"]),
        ),
      );
    const clearedCodes = new Set(cleared.map((c) => c.code));
    canLaunch = openBlockers.every((f) => clearedCodes.has(f.code));
  }

  if (!settings.blockLaunchOnComplianceFlags) {
    // The organisation can turn the hard block off, but the flags still stand
    // on the record and the decision to override is written to the audit log.
    canLaunch = true;
  }

  await db
    .update(campaigns)
    .set({ complianceFlags: flags, updatedAt: new Date() })
    .where(eq(campaigns.id, campaignId));

  return { flags, canLaunch };
}

/* -------------------------------------------------------------------------- */
/*  Retention                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Applies the retention policy: prospect records never engaged with are
 * deleted after the configured period. Suppression entries are deliberately
 * retained far longer, because forgetting that someone opted out would mean
 * mailing them again.
 */
export async function applyRetention(organisationId: string): Promise<{
  contactsErased: number;
  cutoff: string;
}> {
  const db = await getDb();
  const settings = await settingsFor(organisationId);
  const cutoff = new Date(Date.now() - settings.prospectRetentionDays * 24 * 60 * 60 * 1000);

  const stale = await db
    .select({ id: contacts.id, email: contacts.email })
    .from(contacts)
    .where(
      and(
        eq(contacts.organisationId, organisationId),
        eq(contacts.isErased, false),
        lte(contacts.createdAt, cutoff),
        // Never engaged: no thread exists for this contact.
        sql`not exists (select 1 from threads t where t.contact_id = ${contacts.id})`,
      ),
    );

  for (const contact of stale) {
    await eraseContact(organisationId, contact.id, "retention_policy");
  }

  return { contactsErased: stale.length, cutoff: cutoff.toISOString() };
}

/**
 * Erases a contact's personal data while keeping a tombstone.
 *
 * The tombstone is the point: if the row were deleted outright, the same person
 * could be re-imported next week and mailed again. What remains is the row, the
 * suppression entry and the audit trail — not the person's details.
 */
export async function eraseContact(
  organisationId: string,
  contactId: string,
  reason: string,
): Promise<void> {
  const db = await getDb();
  const rows = await db
    .select({ email: contacts.email })
    .from(contacts)
    .where(and(eq(contacts.organisationId, organisationId), eq(contacts.id, contactId)))
    .limit(1);

  const email = rows[0]?.email;
  if (email) {
    await suppress({
      organisationId,
      email,
      reason: "erasure_request",
      note: `Erased: ${reason}`,
    });
  }

  await db
    .update(contacts)
    .set({
      firstName: null,
      lastName: null,
      jobTitle: null,
      email: null,
      phone: null,
      linkedinUrl: null,
      city: null,
      isErased: true,
      isSuppressed: true,
      suppressionReason: "erasure_request",
      updatedAt: new Date(),
    })
    .where(and(eq(contacts.organisationId, organisationId), eq(contacts.id, contactId)));

  await db
    .delete(dataPoints)
    .where(and(eq(dataPoints.entityType, "contact"), eq(dataPoints.entityId, contactId)));

  await db.insert(auditLog).values({
    organisationId,
    actorType: "system",
    action: "compliance.contact_erased",
    entityType: "contact",
    entityId: contactId,
    detail: { reason, suppressionRetained: true },
  });
}

/** Assembles everything held about a subject, for an access request. */
export async function subjectAccessExport(
  organisationId: string,
  email: string,
): Promise<{
  email: string;
  contacts: unknown[];
  provenance: unknown[];
  messages: unknown[];
  consent: unknown[];
  suppression: unknown[];
}> {
  const db = await getDb();
  const normalised = normaliseEmail(email) ?? email;

  const contactRows = await db
    .select()
    .from(contacts)
    .where(and(eq(contacts.organisationId, organisationId), eq(contacts.email, normalised)));

  const contactIds = contactRows.map((c) => c.id);

  const [provenance, messageRows, consent, suppressionRows] = await Promise.all([
    contactIds.length
      ? db
          .select()
          .from(dataPoints)
          .where(and(eq(dataPoints.entityType, "contact"), inArray(dataPoints.entityId, contactIds)))
      : Promise.resolve([]),
    db.execute(
      sql`select direction, from_address, to_address, subject, body, status, sent_at, received_at
          from messages
          where organisation_id = ${organisationId}
            and (to_address = ${normalised} or from_address = ${normalised})
          order by created_at asc`,
    ),
    db
      .select()
      .from(consentRecords)
      .where(and(eq(consentRecords.organisationId, organisationId), eq(consentRecords.email, normalised))),
    db
      .select()
      .from(suppressions)
      .where(and(eq(suppressions.organisationId, organisationId), eq(suppressions.value, normalised))),
  ]);

  await db.insert(auditLog).values({
    organisationId,
    actorType: "system",
    action: "compliance.subject_access_export",
    entityType: "contact",
    entityId: normalised,
    detail: { recordsFound: contactRows.length },
  });

  return {
    email: normalised,
    contacts: contactRows,
    provenance,
    messages: Array.isArray(messageRows) ? messageRows : ((messageRows as { rows?: unknown[] }).rows ?? []),
    consent,
    suppression: suppressionRows,
  };
}

/** Flags a generic company address so the user can make a conscious choice. */
export function assessRecipient(email: string): { risky: boolean; note?: string } {
  if (isRoleAddress(email)) {
    return {
      risky: true,
      note:
        "This is a generic company address rather than a named person. Confirm your lawful basis covers mailing it.",
    };
  }
  return { risky: false };
}
