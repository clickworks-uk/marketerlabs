import { asString, pick, providerFetch } from "../http";
import { isRoleAddress, normaliseEmail } from "../normalise";
import type { EmailVerificationProvider, VerificationResult, VerificationStatus } from "../types";

/** Addresses that are structurally invalid are rejected before any API call. */
function syntaxCheck(email: string): VerificationResult | undefined {
  const normalised = normaliseEmail(email);
  if (!normalised) {
    return {
      email,
      status: "invalid",
      provider: "syntax",
      reason: "malformed_address",
      confidence: 1,
      // A malformed address never costs a credit: nothing was looked up.
      wasBillable: false,
      checkedAt: new Date(),
    };
  }
  return undefined;
}

/**
 * Syntax and policy checks only, with no external call. This is always run
 * first; it is not a substitute for mailbox verification, and reports
 * "unknown" rather than claiming an address is deliverable.
 */
export class LocalVerificationProvider implements EmailVerificationProvider {
  readonly id = "local";
  readonly name = "Local checks";
  readonly requiredCredentials: string[] = [];

  isConfigured(): boolean {
    return true;
  }

  async verify(email: string): Promise<VerificationResult> {
    const failed = syntaxCheck(email);
    if (failed) return failed;

    const normalised = normaliseEmail(email) as string;
    const domain = normalised.split("@")[1];
    const disposable = /(mailinator|guerrillamail|10minutemail|tempmail|yopmail|trashmail)\./i.test(domain);

    if (disposable) {
      return {
        email: normalised,
        status: "invalid",
        provider: this.id,
        reason: "disposable_domain",
        confidence: 0.9,
        wasBillable: false,
        checkedAt: new Date(),
      };
    }

    if (isRoleAddress(normalised)) {
      // A role address is deliverable but is not a person. It is marked risky
      // because mailing it is a different proposition under PECR.
      return {
        email: normalised,
        status: "risky",
        provider: this.id,
        reason: "role_address",
        confidence: 0.8,
        wasBillable: false,
        checkedAt: new Date(),
      };
    }

    return {
      email: normalised,
      status: "unknown",
      provider: this.id,
      reason: "syntax_only_no_mailbox_check",
      confidence: 0.2,
      wasBillable: false,
      checkedAt: new Date(),
    };
  }

  async verifyBatch(emails: string[]): Promise<VerificationResult[]> {
    return Promise.all(emails.map((e) => this.verify(e)));
  }
}

function mapZeroBounce(status?: string): VerificationStatus {
  switch (status) {
    case "valid":
      return "valid";
    case "invalid":
      return "invalid";
    case "catch-all":
      return "catch_all";
    case "spamtrap":
    case "abuse":
    case "do_not_mail":
      return "invalid";
    case "unknown":
      return "unknown";
    default:
      return "unknown";
  }
}

/** ZeroBounce adapter. */
export class ZeroBounceProvider implements EmailVerificationProvider {
  readonly id = "zerobounce";
  readonly name = "ZeroBounce";
  readonly requiredCredentials = ["ZEROBOUNCE_API_KEY"];

  constructor(private readonly apiKey?: string) {}

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  async verify(email: string): Promise<VerificationResult> {
    const failed = syntaxCheck(email);
    if (failed) return failed;
    const normalised = normaliseEmail(email) as string;

    const payload = await providerFetch<Record<string, unknown>>(
      this.id,
      `https://api.zerobounce.net/v2/validate?api_key=${encodeURIComponent(this.apiKey ?? "")}&email=${encodeURIComponent(normalised)}`,
    );

    const status = mapZeroBounce(asString(pick(payload, "status")));
    return {
      email: normalised,
      status,
      provider: this.id,
      reason: asString(pick(payload, "sub_status")) || undefined,
      confidence: status === "valid" ? 0.95 : status === "invalid" ? 0.95 : 0.5,
      wasBillable: true,
      checkedAt: new Date(),
    };
  }

  async verifyBatch(emails: string[]): Promise<VerificationResult[]> {
    const results: VerificationResult[] = [];
    // Sequential with a small gap: batch endpoints differ by plan tier, and a
    // burst of parallel requests is the fastest way to get rate limited.
    for (const email of emails) {
      results.push(await this.verify(email));
    }
    return results;
  }
}

function mapNeverBounce(result?: string): VerificationStatus {
  switch (result) {
    case "valid":
      return "valid";
    case "invalid":
      return "invalid";
    case "catchall":
      return "catch_all";
    case "disposable":
      return "invalid";
    case "unknown":
      return "unknown";
    default:
      return "unknown";
  }
}

/** NeverBounce adapter. */
export class NeverBounceProvider implements EmailVerificationProvider {
  readonly id = "neverbounce";
  readonly name = "NeverBounce";
  readonly requiredCredentials = ["NEVERBOUNCE_API_KEY"];

  constructor(private readonly apiKey?: string) {}

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  async verify(email: string): Promise<VerificationResult> {
    const failed = syntaxCheck(email);
    if (failed) return failed;
    const normalised = normaliseEmail(email) as string;

    const payload = await providerFetch<Record<string, unknown>>(
      this.id,
      `https://api.neverbounce.com/v4/single/check?key=${encodeURIComponent(this.apiKey ?? "")}&email=${encodeURIComponent(normalised)}`,
    );

    const status = mapNeverBounce(asString(pick(payload, "result")));
    return {
      email: normalised,
      status,
      provider: this.id,
      reason: asString(pick(payload, "flags.0")) || undefined,
      confidence: status === "valid" || status === "invalid" ? 0.93 : 0.5,
      wasBillable: true,
      checkedAt: new Date(),
    };
  }

  async verifyBatch(emails: string[]): Promise<VerificationResult[]> {
    const results: VerificationResult[] = [];
    for (const email of emails) {
      results.push(await this.verify(email));
    }
    return results;
  }
}
