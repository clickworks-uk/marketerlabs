/** Shared normalisation used for de-duplication across every provider. */

const WWW = /^www\./i;

/**
 * Reduces a URL or bare host to a comparable registrable host. Used as the
 * de-duplication key for companies, so "https://WWW.Example.co.uk/about" and
 * "example.co.uk" are recognised as the same business.
 */
export function normaliseDomain(input?: string | null): string | undefined {
  if (!input) return undefined;
  let value = input.trim().toLowerCase();
  if (!value) return undefined;
  if (!value.includes("://")) value = `https://${value}`;
  try {
    const url = new URL(value);
    const host = url.hostname.replace(WWW, "");
    return host.includes(".") ? host : undefined;
  } catch {
    return undefined;
  }
}

/** Lower-cases and trims an address for suppression and duplicate checks. */
export function normaliseEmail(input?: string | null): string | undefined {
  if (!input) return undefined;
  const value = input.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : undefined;
}

export function emailDomain(email?: string | null): string | undefined {
  const normalised = normaliseEmail(email);
  return normalised?.split("@")[1];
}

/** Collapses a company name for fuzzy duplicate detection. */
export function companyNameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(ltd|limited|llp|plc|inc|incorporated|llc|co|company|group|holdings|uk)\b/g, "")
    .replace(/[^a-z0-9]/g, "");
}

const SENIORITY_PATTERNS: [RegExp, string][] = [
  [/\b(owner|proprietor|sole trader)\b/i, "owner"],
  [/\b(founder|co-?founder)\b/i, "founder"],
  [/\b(ceo|chief executive|cto|cfo|coo|cmo|chief [a-z]+ officer|managing director|md)\b/i, "c_level"],
  [/\b(partner|equity partner)\b/i, "partner"],
  [/\b(vp|vice president)\b/i, "vp"],
  [/\bdirector\b/i, "director"],
  [/\bhead of\b/i, "head"],
  [/\bmanager\b/i, "manager"],
  [/\b(senior|lead|principal)\b/i, "senior"],
  [/\b(assistant|junior|coordinator|executive|associate)\b/i, "entry"],
];

/** Derives seniority from a job title. Returns "unknown" rather than guessing. */
export function inferSeniority(jobTitle?: string | null): string {
  if (!jobTitle) return "unknown";
  for (const [pattern, seniority] of SENIORITY_PATTERNS) {
    if (pattern.test(jobTitle)) return seniority;
  }
  return "unknown";
}

const DEPARTMENT_PATTERNS: [RegExp, string][] = [
  [/\b(ceo|chief executive|managing director|owner|founder|proprietor|partner)\b/i, "executive"],
  [/\b(marketing|brand|growth|demand gen|seo|content|communications|comms)\b/i, "marketing"],
  [/\b(sales|business development|bdm|account executive|revenue)\b/i, "sales"],
  [/\b(operations|ops|service|delivery|logistics|production)\b/i, "operations"],
  [/\b(finance|financial|accounts|accounting|controller|treasur)\b/i, "finance"],
  [/\b(it|information technology|systems|infrastructure|network)\b/i, "it"],
  [/\b(hr|human resources|people|talent|recruit)\b/i, "hr"],
  [/\bproduct\b/i, "product"],
  [/\b(engineer|developer|technical|cto|architect)\b/i, "engineering"],
  [/\b(legal|counsel|compliance)\b/i, "legal"],
];

export function inferDepartment(jobTitle?: string | null): string {
  if (!jobTitle) return "other";
  for (const [pattern, department] of DEPARTMENT_PATTERNS) {
    if (pattern.test(jobTitle)) return department;
  }
  return "other";
}

/** Maps an employee count to the band used for display and filtering. */
export function employeeBand(count?: number | null): string | undefined {
  if (count === undefined || count === null) return undefined;
  if (count <= 4) return "1-4";
  if (count <= 10) return "5-10";
  if (count <= 50) return "11-50";
  if (count <= 200) return "51-200";
  if (count <= 500) return "201-500";
  if (count <= 1000) return "501-1000";
  return "1000+";
}

/** Addresses that belong to a function rather than a person. */
export function isRoleAddress(email?: string | null): boolean {
  const normalised = normaliseEmail(email);
  if (!normalised) return false;
  const local = normalised.split("@")[0];
  return /^(info|enquiries|enquiry|contact|hello|hi|admin|office|sales|support|help|accounts|billing|team|mail|post|reception|careers|jobs|hr|noreply|no-reply|donotreply|webmaster|postmaster|abuse)$/.test(
    local,
  );
}
