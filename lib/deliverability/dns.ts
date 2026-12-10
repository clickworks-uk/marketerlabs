import { promises as dns } from "node:dns";

/**
 * DNS authentication checks for outbound domains.
 *
 * These are real lookups against the live DNS, reported with the record that
 * was found. The module tells a customer what is actually published and what
 * to change, and it does not promise inbox placement — no sender can.
 */

export interface DnsRecommendation {
  check: string;
  severity: "info" | "warning" | "critical";
  action: string;
  recordType?: string;
  host?: string;
  value?: string;
}

export interface SpfResult {
  status: "pass" | "fail" | "missing" | "multiple_records" | "unchecked";
  record?: string;
  /** Includes found in the record, so a customer can see who may send. */
  includes: string[];
  /** SPF permits at most 10 DNS-querying mechanisms. */
  lookupCount: number;
  all?: "-all" | "~all" | "?all" | "+all";
}

export interface DkimResult {
  status: "pass" | "fail" | "missing" | "unchecked";
  selector?: string;
  record?: string;
  keyBits?: number;
}

export interface DmarcResult {
  status: "pass" | "fail" | "missing" | "unchecked";
  record?: string;
  policy: "none" | "quarantine" | "reject" | "unknown";
  subdomainPolicy?: string;
  percentage?: number;
  reportingAddresses: string[];
  alignment: { dkim?: string; spf?: string };
}

export interface DomainCheck {
  domain: string;
  /** False when DNS could not be queried at all — see `lookupError`. */
  resolved: boolean;
  lookupError?: string;
  spf: SpfResult;
  dkim: DkimResult;
  dmarc: DmarcResult;
  mx: string[];
  recommendations: DnsRecommendation[];
  checkedAt: string;
}

/** Selectors used by the sending providers this platform supports. */
const COMMON_SELECTORS = [
  "google",
  "selector1",
  "selector2",
  "resend",
  "s1",
  "s2",
  "k1",
  "k2",
  "mail",
  "dkim",
  "default",
  "sendgrid",
  "smtpapi",
  "mandrill",
  "pm",
  "zmail",
];

async function txt(host: string): Promise<string[]> {
  try {
    const records = await dns.resolveTxt(host);
    return records.map((chunks) => chunks.join(""));
  } catch {
    return [];
  }
}

/**
 * Establishes whether this domain can be looked up at all, before any
 * conclusion is drawn from a missing record.
 *
 * This distinction matters a great deal in practice. A failed query and an
 * absent record look identical at the call site, and conflating them would
 * tell a customer whose SPF is published and correct that they have none,
 * sending them to "fix" DNS that was never broken. So nothing is reported as
 * missing unless the domain is known to resolve.
 */
async function domainResolves(domain: string): Promise<{ resolved: boolean; error?: string }> {
  // Nameservers first: a registered domain has them even with no A record.
  try {
    const ns = await dns.resolveNs(domain);
    if (ns.length) return { resolved: true };
  } catch {
    // Fall through and try the other record types before giving up.
  }

  for (const probe of [
    () => dns.resolve4(domain),
    () => dns.resolve6(domain),
    () => dns.resolveMx(domain),
    () => dns.resolveSoa(domain),
  ]) {
    try {
      const result = await probe();
      if (result) return { resolved: true };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // A refused or failing resolver is a problem with the lookup, not the
      // domain, and is reported as such immediately.
      if (code && ["ESERVFAIL", "ECONNREFUSED", "ETIMEOUT", "EREFUSED", "ECANCELLED"].includes(code)) {
        return { resolved: false, error: `DNS resolver returned ${code}.` };
      }
    }
  }

  return {
    resolved: false,
    error:
      "No nameserver, address, MX or SOA record could be retrieved. Either the domain does not exist, or this server cannot reach a DNS resolver.",
  };
}

/** SPF mechanisms that cost a DNS lookup each, against the limit of ten. */
const LOOKUP_MECHANISMS = /(^|\s)(include:|a[:\s]|mx[:\s]|ptr|exists:|redirect=)/g;

export async function checkSpf(domain: string): Promise<SpfResult> {
  const records = (await txt(domain)).filter((r) => /^v=spf1\b/i.test(r.trim()));

  if (records.length === 0) return { status: "missing", includes: [], lookupCount: 0 };
  // More than one SPF record is a hard failure in the specification: receivers
  // are told to treat it as permerror, which is worse than having none.
  if (records.length > 1) {
    return { status: "multiple_records", record: records.join(" ||| "), includes: [], lookupCount: 0 };
  }

  const record = records[0];
  const includes = [...record.matchAll(/include:([^\s]+)/gi)].map((m) => m[1]);
  const lookupCount = (record.match(LOOKUP_MECHANISMS) ?? []).length;
  const allMatch = record.match(/([-~?+])all\b/);
  const all = allMatch ? (`${allMatch[1]}all` as SpfResult["all"]) : undefined;

  return {
    status: lookupCount > 10 ? "fail" : "pass",
    record,
    includes,
    lookupCount,
    all,
  };
}

export async function checkDkim(domain: string, knownSelector?: string): Promise<DkimResult> {
  const selectors = knownSelector ? [knownSelector, ...COMMON_SELECTORS] : COMMON_SELECTORS;

  for (const selector of selectors) {
    const records = await txt(`${selector}._domainkey.${domain}`);
    const record = records.find((r) => /v=DKIM1|p=/i.test(r));
    if (!record) continue;

    const publicKey = record.match(/p=([A-Za-z0-9+/=]+)/)?.[1];
    // A published selector with an empty p= is a revoked key, which fails.
    if (!publicKey) return { status: "fail", selector, record };

    // Rough modulus size from the base64 DER length, enough to spot a 1024-bit
    // key that should be rotated to 2048.
    const keyBits = Math.round((publicKey.length * 6) / 8 / 1.2 / 16) * 16 * 8;
    return { status: "pass", selector, record, keyBits: keyBits > 3000 ? 2048 : keyBits > 1200 ? 2048 : 1024 };
  }

  return { status: "missing" };
}

export async function checkDmarc(domain: string): Promise<DmarcResult> {
  const records = (await txt(`_dmarc.${domain}`)).filter((r) => /^v=DMARC1\b/i.test(r.trim()));
  if (!records.length) {
    return { status: "missing", policy: "unknown", reportingAddresses: [], alignment: {} };
  }

  const record = records[0];
  const tag = (name: string) => record.match(new RegExp(`${name}\\s*=\\s*([^;]+)`, "i"))?.[1]?.trim();
  const policyRaw = tag("p")?.toLowerCase();
  const policy: DmarcResult["policy"] =
    policyRaw === "none" || policyRaw === "quarantine" || policyRaw === "reject" ? policyRaw : "unknown";

  return {
    status: policy === "unknown" ? "fail" : "pass",
    record,
    policy,
    subdomainPolicy: tag("sp"),
    percentage: tag("pct") ? Number(tag("pct")) : 100,
    reportingAddresses: [
      ...(tag("rua")?.split(",").map((a) => a.trim()) ?? []),
      ...(tag("ruf")?.split(",").map((a) => a.trim()) ?? []),
    ].filter(Boolean),
    alignment: { dkim: tag("adkim"), spf: tag("aspf") },
  };
}

async function resolveMx(domain: string): Promise<string[]> {
  try {
    const records = await dns.resolveMx(domain);
    return records.sort((a, b) => a.priority - b.priority).map((r) => `${r.priority} ${r.exchange}`);
  } catch {
    return [];
  }
}

/**
 * Runs all three checks and turns the results into specific, actionable
 * recommendations with the exact record to publish where one can be given.
 */
export async function checkDomain(domain: string, knownSelector?: string): Promise<DomainCheck> {
  const resolution = await domainResolves(domain);

  if (!resolution.resolved) {
    // Report honestly that nothing is known, rather than inventing an absence.
    return {
      domain,
      resolved: false,
      lookupError: resolution.error,
      spf: { status: "unchecked", includes: [], lookupCount: 0 },
      dkim: { status: "unchecked" },
      dmarc: { status: "unchecked", policy: "unknown", reportingAddresses: [], alignment: {} },
      mx: [],
      recommendations: [
        {
          check: "DNS",
          severity: "critical",
          action: `DNS for ${domain} could not be queried, so its SPF, DKIM and DMARC are unknown rather than absent. ${resolution.error ?? ""} Check the domain is spelled correctly and that this server can reach a DNS resolver, then run the check again.`,
        },
      ],
      checkedAt: new Date().toISOString(),
    };
  }

  const [spf, dkim, dmarc, mx] = await Promise.all([
    checkSpf(domain),
    checkDkim(domain, knownSelector),
    checkDmarc(domain),
    resolveMx(domain),
  ]);

  const recommendations: DnsRecommendation[] = [];

  /* --- SPF --- */
  if (spf.status === "missing") {
    recommendations.push({
      check: "SPF",
      severity: "critical",
      action:
        "No SPF record is published. Add one naming every service that sends for this domain, and end it with ~all or -all. Without SPF, receivers have no list of permitted senders.",
      recordType: "TXT",
      host: domain,
      value: "v=spf1 include:_spf.google.com ~all",
    });
  } else if (spf.status === "multiple_records") {
    recommendations.push({
      check: "SPF",
      severity: "critical",
      action:
        "More than one SPF record is published. Receivers treat this as a permanent error, which is worse than having no SPF at all. Merge them into a single record.",
      recordType: "TXT",
      host: domain,
    });
  } else {
    if (spf.lookupCount > 10) {
      recommendations.push({
        check: "SPF",
        severity: "critical",
        action: `This record uses ${spf.lookupCount} DNS-querying mechanisms; the limit is 10, and over it SPF fails outright. Remove unused includes or flatten them.`,
        recordType: "TXT",
        host: domain,
      });
    } else if (spf.lookupCount > 8) {
      recommendations.push({
        check: "SPF",
        severity: "warning",
        action: `This record uses ${spf.lookupCount} of the 10 permitted DNS lookups. Adding another sending service may break it.`,
      });
    }
    if (spf.all === "+all") {
      recommendations.push({
        check: "SPF",
        severity: "critical",
        action: '"+all" authorises the entire internet to send as this domain. Change it to ~all or -all.',
        recordType: "TXT",
        host: domain,
      });
    } else if (spf.all === "?all" || !spf.all) {
      recommendations.push({
        check: "SPF",
        severity: "warning",
        action: 'The record has no enforcing "all" mechanism. End it with ~all (softfail) or -all (fail).',
      });
    }
  }

  /* --- DKIM --- */
  if (dkim.status === "missing") {
    recommendations.push({
      check: "DKIM",
      severity: "critical",
      action:
        "No DKIM key was found on any common selector. Generate a key in your sending provider and publish the TXT record it gives you. DKIM is what survives forwarding, and DMARC needs it.",
      recordType: "TXT",
      host: `<selector>._domainkey.${domain}`,
    });
  } else if (dkim.status === "fail") {
    recommendations.push({
      check: "DKIM",
      severity: "critical",
      action: `The selector "${dkim.selector}" is published but carries no public key, which means a revoked key. Republish the record from your provider.`,
    });
  } else if (dkim.keyBits && dkim.keyBits < 2048) {
    recommendations.push({
      check: "DKIM",
      severity: "warning",
      action: `The DKIM key on selector "${dkim.selector}" looks like 1024-bit. Rotate to 2048-bit.`,
    });
  }

  /* --- DMARC --- */
  if (dmarc.status === "missing") {
    recommendations.push({
      check: "DMARC",
      severity: "critical",
      action:
        "No DMARC record is published. Start at p=none with a reporting address to see who is sending as you, then tighten to quarantine and reject once SPF and DKIM pass consistently.",
      recordType: "TXT",
      host: `_dmarc.${domain}`,
      value: `v=DMARC1; p=none; rua=mailto:dmarc@${domain}; adkim=s; aspf=s`,
    });
  } else {
    if (dmarc.policy === "none") {
      recommendations.push({
        check: "DMARC",
        severity: "warning",
        action:
          "The policy is p=none, which monitors but asks receivers to do nothing about failures. Once SPF and DKIM pass reliably, move to p=quarantine and then p=reject.",
      });
    }
    if (!dmarc.reportingAddresses.length) {
      recommendations.push({
        check: "DMARC",
        severity: "warning",
        action: "No rua reporting address is set, so you receive no aggregate reports and cannot see failures.",
        recordType: "TXT",
        host: `_dmarc.${domain}`,
      });
    }
    if ((dmarc.percentage ?? 100) < 100) {
      recommendations.push({
        check: "DMARC",
        severity: "info",
        action: `The policy applies to only ${dmarc.percentage}% of mail (pct=${dmarc.percentage}). Raise it to 100 once you are confident.`,
      });
    }
  }

  /* --- MX --- */
  if (!mx.length) {
    recommendations.push({
      check: "MX",
      severity: "warning",
      action:
        "No MX records are published, so this domain cannot receive mail. Replies and bounces to it will fail, and receivers treat a send-only domain with suspicion.",
      recordType: "MX",
      host: domain,
    });
  }

  if (spf.status === "pass" && dkim.status === "pass" && dmarc.status === "pass" && dmarc.policy !== "none") {
    recommendations.push({
      check: "Overall",
      severity: "info",
      action:
        "SPF, DKIM and DMARC are all published and DMARC is enforcing. Authentication is correctly configured. Note that authentication is a prerequisite for delivery, not a guarantee of it: no provider can promise inbox placement.",
    });
  }

  return { domain, resolved: true, spf, dkim, dmarc, mx, recommendations, checkedAt: new Date().toISOString() };
}

/**
 * Whether a domain looks like the organisation's main business domain.
 *
 * This matters because cold outbound from the domain a business runs on its
 * invoices, client mail and password resets risks that domain's reputation. If
 * it is detected, the platform warns and requires an explicit acknowledgement
 * rather than quietly letting it happen.
 */
export async function looksLikePrimaryBusinessDomain(domain: string): Promise<{
  likely: boolean;
  reasons: string[];
  /** False when DNS could not be queried, so `likely: false` proves nothing. */
  determined: boolean;
}> {
  const reasons: string[] = [];
  const resolution = await domainResolves(domain);
  if (!resolution.resolved) {
    // Fail safe: an unknown domain is treated as a primary business domain, so
    // the acknowledgement is still required rather than silently skipped.
    return {
      likely: true,
      determined: false,
      reasons: [
        `DNS for ${domain} could not be queried, so whether this is a primary business domain is unknown. It is treated as one until checked.`,
      ],
    };
  }
  const mx = await resolveMx(domain);

  if (mx.length) {
    reasons.push(`The domain receives mail (${mx.length} MX record${mx.length === 1 ? "" : "s"}), so real mailboxes live on it.`);
  }

  const root = await txt(domain);
  if (root.some((r) => /google-site-verification|MS=|facebook-domain-verification|stripe-verification/i.test(r))) {
    reasons.push("Service verification records are present, which suggests the domain is used for business systems.");
  }

  // A dedicated outbound domain is usually a recent variant of the main one.
  const looksDedicated = /(^|[.-])(mail|email|outbound|go|send|try|get|hq|reach|connect)[.-]/i.test(domain);
  if (looksDedicated) {
    reasons.push("The name follows the usual pattern of a dedicated outbound domain.");
  }

  return { likely: mx.length > 0 && !looksDedicated, determined: true, reasons };
}
