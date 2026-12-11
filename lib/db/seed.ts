/**
 * Seeds a working organisation so the platform is explorable immediately.
 *
 * About the sample companies below: they are invented, and every one is marked
 * with the provider `sample_dataset` and usage restrictions that forbid use for
 * outreach. That is not a formality — the send engine reads those restrictions
 * and refuses to mail them. Nothing here is a real business, nothing here is a
 * real person, and none of it can be emailed. Connect a licensed data provider
 * for real prospects.
 */
import { getDb } from "./client";
import {
  availabilityProfiles,
  brandProfiles,
  companies,
  complianceSettings,
  contacts,
  creditPrices,
  dataPoints,
  exclusionEntries,
  exclusionLists,
  mailboxes,
  memberships,
  organisations,
  prospectListMembers,
  prospectLists,
  providerConnections,
  sendingDomains,
  services,
  users,
} from "./schema";
import { DEFAULT_PRICES, grant } from "@/lib/credits";
import { DEFAULT_COUNTRY_RULES } from "@/lib/compliance";
import { employeeBand, inferDepartment, inferSeniority } from "@/lib/providers/normalise";

const SAMPLE_RESTRICTIONS = {
  exportable: true,
  // The control that matters: sample data cannot be used for outreach, and the
  // engine enforces it rather than merely displaying it.
  allowedForOutreach: false,
  licence: "Illustrative sample data, not licensed business data",
  notes:
    "Invented records included so the interface can be explored. Not real businesses or people, and blocked from outbound sending by their recorded terms.",
};

interface SampleCompany {
  name: string;
  website: string;
  domain: string;
  industry: string;
  subIndustry?: string;
  city: string;
  region: string;
  postcode: string;
  employeeCount: number;
  revenueMin?: number;
  revenueMax?: number;
  description: string;
  technologies: string[];
  growthSignals?: { type: string; detail: string; observedAt: string; source: string }[];
  contacts: { firstName: string; lastName: string; jobTitle: string; email: string; phone?: string }[];
}

/** Invented West Midlands SMEs, matching the specification's own example. */
const SAMPLE_COMPANIES: SampleCompany[] = [
  {
    name: "Example Brierley Motors (sample)",
    website: "https://example-brierley-motors.test",
    domain: "example-brierley-motors.test",
    industry: "Automotive",
    subIndustry: "Independent garage",
    city: "Dudley",
    region: "West Midlands",
    postcode: "DY5 1AA",
    employeeCount: 11,
    revenueMin: 600_000,
    revenueMax: 900_000,
    description:
      "Sample record. Independent garage offering MOT testing, servicing and diagnostics to local motorists.",
    technologies: ["WordPress", "Universal Analytics (deprecated)", "jQuery"],
    contacts: [
      { firstName: "Sample", lastName: "Owner", jobTitle: "Managing Director", email: "owner@example-brierley-motors.test", phone: "+44 1384 000000" },
      { firstName: "Sample", lastName: "Manager", jobTitle: "Service Manager", email: "service@example-brierley-motors.test" },
    ],
  },
  {
    name: "Example Tipton Bodyworks (sample)",
    website: "https://example-tipton-bodyworks.test",
    domain: "example-tipton-bodyworks.test",
    industry: "Automotive",
    subIndustry: "Body repair",
    city: "Tipton",
    region: "West Midlands",
    postcode: "DY4 7AA",
    employeeCount: 7,
    revenueMin: 350_000,
    revenueMax: 500_000,
    description: "Sample record. Accident repair and paint specialist working with local insurers.",
    technologies: ["Wix"],
    growthSignals: [
      {
        type: "hiring",
        detail: "Sample signal: two vacancies advertised for panel beaters.",
        observedAt: new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString(),
        source: "sample_dataset",
      },
    ],
    contacts: [
      { firstName: "Sample", lastName: "Proprietor", jobTitle: "Owner", email: "hello@example-tipton-bodyworks.test" },
    ],
  },
  {
    name: "Example Jewellery Quarter Garage (sample)",
    website: "https://example-jq-garage.test",
    domain: "example-jq-garage.test",
    industry: "Automotive",
    city: "Birmingham",
    region: "West Midlands",
    postcode: "B18 6NF",
    employeeCount: 24,
    revenueMin: 1_200_000,
    revenueMax: 1_800_000,
    description: "Sample record. Servicing and fleet maintenance for small commercial operators across Birmingham.",
    technologies: ["WordPress", "WooCommerce", "Google Analytics 4", "Mailchimp"],
    contacts: [
      { firstName: "Sample", lastName: "Director", jobTitle: "Managing Director", email: "md@example-jq-garage.test", phone: "+44 121 000000" },
      { firstName: "Sample", lastName: "Marketer", jobTitle: "Marketing Manager", email: "marketing@example-jq-garage.test" },
    ],
  },
  {
    name: "Example Wolverhampton Tyres (sample)",
    website: "https://example-wolves-tyres.test",
    domain: "example-wolves-tyres.test",
    industry: "Automotive",
    subIndustry: "Tyres and exhausts",
    city: "Wolverhampton",
    region: "West Midlands",
    postcode: "WV1 1AA",
    employeeCount: 15,
    revenueMin: 800_000,
    revenueMax: 1_100_000,
    description: "Sample record. Tyre fitting, wheel alignment and exhaust replacement across three sites.",
    technologies: ["Squarespace", "Meta Pixel"],
    growthSignals: [
      {
        type: "expansion",
        detail: "Sample signal: a third site opened in Bilston.",
        observedAt: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString(),
        source: "sample_dataset",
      },
    ],
    contacts: [
      { firstName: "Sample", lastName: "Owner", jobTitle: "Director", email: "director@example-wolves-tyres.test" },
    ],
  },
  {
    name: "Example Walsall Fleet Services (sample)",
    website: "https://example-walsall-fleet.test",
    domain: "example-walsall-fleet.test",
    industry: "Automotive",
    subIndustry: "Fleet maintenance",
    city: "Walsall",
    region: "West Midlands",
    postcode: "WS1 1AA",
    employeeCount: 42,
    revenueMin: 2_400_000,
    revenueMax: 3_200_000,
    description: "Sample record. Contract maintenance for van and HGV fleets in the Black Country.",
    technologies: ["WordPress", "HubSpot", "Google Tag Manager"],
    contacts: [
      { firstName: "Sample", lastName: "Operations", jobTitle: "Operations Director", email: "ops@example-walsall-fleet.test", phone: "+44 1922 000000" },
      { firstName: "Sample", lastName: "Finance", jobTitle: "Finance Director", email: "finance@example-walsall-fleet.test" },
    ],
  },
  {
    name: "Example Midlands Accountancy (sample)",
    website: "https://example-midlands-accountancy.test",
    domain: "example-midlands-accountancy.test",
    industry: "Accounting",
    city: "Birmingham",
    region: "West Midlands",
    postcode: "B3 2AA",
    employeeCount: 38,
    revenueMin: 2_000_000,
    revenueMax: 2_800_000,
    description: "Sample record. Chartered accountants serving owner-managed businesses across the Midlands.",
    technologies: ["WordPress", "Google Analytics 4"],
    contacts: [
      { firstName: "Sample", lastName: "Partner", jobTitle: "Managing Partner", email: "partner@example-midlands-accountancy.test" },
      { firstName: "Sample", lastName: "Practice", jobTitle: "Practice Manager", email: "practice@example-midlands-accountancy.test" },
    ],
  },
  {
    name: "Example Coventry Engineering (sample)",
    website: "https://example-coventry-engineering.test",
    domain: "example-coventry-engineering.test",
    industry: "Manufacturing",
    subIndustry: "Precision engineering",
    city: "Coventry",
    region: "West Midlands",
    postcode: "CV1 1AA",
    employeeCount: 76,
    revenueMin: 5_000_000,
    revenueMax: 7_000_000,
    description: "Sample record. Precision machining and subassembly for automotive and aerospace customers.",
    technologies: ["Umbraco"],
    contacts: [
      { firstName: "Sample", lastName: "Commercial", jobTitle: "Commercial Director", email: "commercial@example-coventry-engineering.test" },
    ],
  },
  {
    name: "Example Black Country Plumbing (sample)",
    website: "https://example-bc-plumbing.test",
    domain: "example-bc-plumbing.test",
    industry: "Trades",
    subIndustry: "Plumbing and heating",
    city: "Dudley",
    region: "West Midlands",
    postcode: "DY1 1AA",
    employeeCount: 9,
    revenueMin: 400_000,
    revenueMax: 650_000,
    description: "Sample record. Domestic and commercial plumbing, boiler installation and servicing.",
    technologies: [],
    contacts: [
      { firstName: "Sample", lastName: "Owner", jobTitle: "Owner", email: "info@example-bc-plumbing.test" },
    ],
  },
];

export async function seed(): Promise<void> {
  const db = await getDb();

  const existing = await db.select({ id: organisations.id }).from(organisations).limit(1);
  if (existing.length) {
    console.log("An organisation already exists; nothing was seeded.");
    return;
  }

  /* --- Organisation, user, membership --- */
  const [organisation] = await db
    .insert(organisations)
    .values({ name: "Clickworks", slug: "clickworks", kind: "agency", country: "GB" })
    .returning();

  const [user] = await db
    .insert(users)
    .values({ email: "owner@clickworks.example", name: "Account Owner" })
    .returning();

  await db.insert(memberships).values({
    organisationId: organisation.id,
    userId: user.id,
    role: "owner",
    capabilities: [],
  });

  /* --- Brand Intelligence --- */
  await db.insert(brandProfiles).values({
    organisationId: organisation.id,
    companyName: "Clickworks",
    website: "https://clickworks.example",
    positioning: "A West Midlands digital agency building websites and running search and paid campaigns for established local businesses.",
    summary: "designs and builds websites and runs digital marketing for small and medium businesses in the West Midlands",
    toneOfVoice: "Plain, direct, no jargon. Written as one business owner to another.",
    approvedClaims: [
      "We build and maintain websites for small and medium businesses.",
      "We run search and paid social campaigns.",
      "We are based in the West Midlands and work with businesses across the region.",
    ],
    prohibitedClaims: [
      "guaranteed first page",
      "guaranteed results",
      "number one on Google",
      "award-winning",
    ],
    idealCustomerProfile: {
      industries: ["Automotive", "Trades", "Accounting", "Manufacturing", "Healthcare", "Property"],
      countries: ["GB"],
      regions: ["West Midlands", "Staffordshire", "Worcestershire", "Shropshire"],
      cities: ["Birmingham", "Wolverhampton", "Dudley", "Walsall", "Coventry"],
      employeeMin: 5,
      employeeMax: 50,
      seniorities: ["owner", "founder", "c_level", "partner", "director"],
      notes: "Established businesses with an outdated or neglected web presence and nobody in-house doing marketing.",
    },
  });

  const serviceRows = await db
    .insert(services)
    .values([
      {
        organisationId: organisation.id,
        name: "Website design and build",
        description: "A new website: design, build, copy support and launch, on a platform the client can maintain.",
        solvesFor: ["website", "performance", "accessibility", "mobile", "content"],
        idealIndustries: ["Automotive", "Trades", "Healthcare", "Property", "Accounting"],
        priceFrom: 3500,
        priceCurrency: "GBP",
        priceModel: "one_off",
        // Deliberately not quotable: the outreach writer and sales agent must
        // not state this figure without a human authorising it.
        priceIsQuotable: false,
      },
      {
        organisationId: organisation.id,
        name: "Search visibility (SEO)",
        description: "Technical fixes, on-page work and content to improve organic search visibility.",
        solvesFor: ["seo", "content", "technology"],
        idealIndustries: ["Automotive", "Trades", "Accounting", "Property"],
        priceFrom: 750,
        priceCurrency: "GBP",
        priceModel: "monthly",
        priceIsQuotable: false,
      },
      {
        organisationId: organisation.id,
        name: "Paid search and social",
        description: "Campaign setup and ongoing management across Google and Meta.",
        solvesFor: ["social", "opportunity"],
        idealIndustries: ["Automotive", "Retail", "Hospitality", "Personal Services"],
        priceFrom: 600,
        priceCurrency: "GBP",
        priceModel: "monthly",
        priceIsQuotable: false,
      },
      {
        organisationId: organisation.id,
        name: "Website care plan",
        description: "Hosting, updates, backups, monitoring and a monthly allowance of changes.",
        solvesFor: ["website", "technology", "performance"],
        idealIndustries: ["Automotive", "Trades", "Accounting"],
        priceFrom: 95,
        priceCurrency: "GBP",
        priceModel: "monthly",
        // One quotable price, so the authorisation boundary is visible in use.
        priceIsQuotable: true,
      },
    ])
    .returning();

  /* --- Compliance --- */
  await db.insert(complianceSettings).values({
    organisationId: organisation.id,
    prospectRetentionDays: 365,
    privacyNoticeUrl: "https://clickworks.example/privacy",
    privacyNoticeSummary:
      "We hold business contact details to tell relevant businesses about our services. You can ask us to stop or to delete your details at any time.",
    organisationPostalAddress: "Clickworks, 1 Example Street, Dudley, DY1 1AA, United Kingdom",
    dataProtectionContact: "privacy@clickworks.example",
    countryRules: DEFAULT_COUNTRY_RULES,
    blockLaunchOnComplianceFlags: true,
    requireHumanCampaignApproval: true,
    requireHumanReplyApproval: true,
  });

  /* --- Credits --- */
  await db.insert(creditPrices).values(DEFAULT_PRICES.map((p) => ({ ...p, organisationId: organisation.id })));
  await grant({
    organisationId: organisation.id,
    amount: 2000,
    description: "Initial allowance",
    actorUserId: user.id,
  });

  /* --- Provider connections, reflecting what is actually configured --- */
  await db.insert(providerConnections).values(
    (
      [
        ["data", "owned", "connected"],
        ["data", "apollo", process.env.APOLLO_API_KEY ? "connected" : "not_configured"],
        ["data", "zoominfo", process.env.ZOOMINFO_USERNAME ? "connected" : "not_configured"],
        ["data", "lusha", process.env.LUSHA_API_KEY ? "connected" : "not_configured"],
        ["data", "crunchbase", process.env.CRUNCHBASE_API_KEY ? "connected" : "not_configured"],
        ["enrichment", "clay", process.env.CLAY_API_KEY ? "connected" : "not_configured"],
        ["verification", "zerobounce", process.env.ZEROBOUNCE_API_KEY ? "connected" : "not_configured"],
        ["verification", "neverbounce", process.env.NEVERBOUNCE_API_KEY ? "connected" : "not_configured"],
        ["sending", "resend", process.env.RESEND_API_KEY ? "connected" : "not_configured"],
        ["sending", "google", process.env.GOOGLE_CLIENT_ID ? "connected" : "not_configured"],
        ["sending", "microsoft", process.env.MICROSOFT_CLIENT_ID ? "connected" : "not_configured"],
        ["calendar", "google", process.env.GOOGLE_CLIENT_ID ? "connected" : "not_configured"],
      ] as const
    ).map(([category, provider, status]) => ({
      organisationId: organisation.id,
      category: category as "data",
      provider,
      status: status as "connected",
    })),
  );

  /* --- Sending infrastructure --- */
  /*
   * gmail.com is recorded as a primary business domain, which it is. That
   * makes the send engine's primary-domain protection fire on this mailbox
   * rather than treating it as a dedicated outbound domain, which is the
   * honest reading: cold outbound from the address you also use for real
   * correspondence puts that correspondence at risk, and Gmail's own sending
   * limits are far below what a campaign assumes.
   */
  const [domain] = await db
    .insert(sendingDomains)
    .values({
      organisationId: organisation.id,
      domain: "gmail.com",
      purpose: "primary_business",
      isPrimaryBusinessDomain: true,
    })
    .returning();

  await db.insert(mailboxes).values({
    organisationId: organisation.id,
    domainId: domain.id,
    provider: "google",
    fromAddress: "getclickworks@gmail.com",
    fromName: "Clickworks",
    replyToAddress: "getclickworks@gmail.com",
    // Disconnected on purpose: a seeded install should not look ready to send.
    status: "disconnected",
    // Gmail's own limit is far lower than a dedicated domain's would be.
    dailySendLimit: 20,
    minSecondsBetweenSends: 300,
  });

  /* --- Availability --- */
  await db.insert(availabilityProfiles).values({
    organisationId: organisation.id,
    userId: user.id,
    name: "Intro call",
    slug: "intro-call",
    durationMinutes: 30,
    timezone: "Europe/London",
    weeklyHours: [
      { day: 1, start: "09:30", end: "16:30" },
      { day: 2, start: "09:30", end: "16:30" },
      { day: 3, start: "09:30", end: "16:30" },
      { day: 4, start: "09:30", end: "16:30" },
      { day: 5, start: "09:30", end: "12:30" },
    ],
    bufferMinutes: 15,
    minNoticeHours: 12,
    maxPerDay: 4,
  });

  /* --- Exclusions --- */
  const [customerList] = await db
    .insert(exclusionLists)
    .values({
      organisationId: organisation.id,
      name: "Existing customers",
      kind: "customers",
      appliedByDefault: true,
    })
    .returning();

  await db.insert(exclusionEntries).values([
    { listId: customerList.id, matchType: "domain", value: "example-existing-customer.test", note: "Sample entry." },
  ]);

  /* --- Sample companies and contacts, with provenance --- */
  const [sampleList] = await db
    .insert(prospectLists)
    .values({
      organisationId: organisation.id,
      name: "Sample: West Midlands automotive",
      description:
        "Invented records so the interface can be explored. Blocked from outbound sending by their recorded terms. Connect a licensed data provider for real prospects.",
    })
    .returning();

  for (const sample of SAMPLE_COMPANIES) {
    const [company] = await db
      .insert(companies)
      .values({
        organisationId: organisation.id,
        name: sample.name,
        website: sample.website,
        domain: sample.domain,
        industry: sample.industry,
        subIndustry: sample.subIndustry,
        city: sample.city,
        region: sample.region,
        postcode: sample.postcode,
        country: "GB",
        employeeCount: sample.employeeCount,
        employeeRange: employeeBand(sample.employeeCount),
        revenueMin: sample.revenueMin,
        revenueMax: sample.revenueMax,
        revenueCurrency: "GBP",
        description: sample.description,
        technologies: sample.technologies,
        businessModel: "b2c",
        growthSignals: sample.growthSignals ?? [],
        enrichmentStatus: "enriched",
        sourceProvider: "sample_dataset",
        firstRetrievedAt: new Date(),
        lastRefreshedAt: new Date(),
      })
      .returning();

    for (const [field, value] of [
      ["industry", sample.industry],
      ["employeeCount", sample.employeeCount],
      ["city", sample.city],
      ["postcode", sample.postcode],
      ["website", sample.website],
      ["technologies", sample.technologies.join(", ")],
    ] as [string, unknown][]) {
      if (value === undefined || value === null || value === "") continue;
      await db.insert(dataPoints).values({
        organisationId: organisation.id,
        entityType: "company",
        entityId: company.id,
        field,
        value: String(value),
        provider: "sample_dataset",
        confidence: 0.5,
        usageRestrictions: SAMPLE_RESTRICTIONS,
        wasBillable: false,
      });
    }

    for (const sampleContact of sample.contacts) {
      const [contact] = await db
        .insert(contacts)
        .values({
          organisationId: organisation.id,
          companyId: company.id,
          firstName: sampleContact.firstName,
          lastName: sampleContact.lastName,
          jobTitle: sampleContact.jobTitle,
          department: inferDepartment(sampleContact.jobTitle) as "other",
          seniority: inferSeniority(sampleContact.jobTitle) as "unknown",
          email: sampleContact.email,
          // Left unverified: nothing here has been checked, and saying it had
          // would be the exact dishonesty this platform is built to avoid.
          emailVerificationStatus: "unverified",
          phone: sampleContact.phone,
          enrichmentStatus: "enriched",
          sourceProvider: "sample_dataset",
          firstRetrievedAt: new Date(),
          lastRefreshedAt: new Date(),
        })
        .returning();

      for (const [field, value] of [
        ["email", sampleContact.email],
        ["jobTitle", sampleContact.jobTitle],
        ["phone", sampleContact.phone],
      ] as [string, unknown][]) {
        if (!value) continue;
        await db.insert(dataPoints).values({
          organisationId: organisation.id,
          entityType: "contact",
          entityId: contact.id,
          field,
          value: String(value),
          provider: "sample_dataset",
          confidence: 0.5,
          usageRestrictions: SAMPLE_RESTRICTIONS,
          wasBillable: false,
        });
      }

      await db.insert(prospectListMembers).values({
        listId: sampleList.id,
        companyId: company.id,
        contactId: contact.id,
      });
    }
  }

  console.log("Seeded:");
  console.log(`  Organisation : ${organisation.name} (${organisation.id})`);
  console.log(`  User         : ${user.email}`);
  console.log(`  Services     : ${serviceRows.length}`);
  console.log(`  Companies    : ${SAMPLE_COMPANIES.length} sample records (cannot be emailed)`);
  console.log(`  Credits      : 2000`);
}

if (process.argv[1] && process.argv[1].includes("seed")) {
  seed()
    .then(() => process.exit(0))
    .catch((error) => {
      console.error("Seed failed:", error);
      process.exit(1);
    });
}
