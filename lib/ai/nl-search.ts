import { z } from "zod";
import type { ProspectFilters } from "@/lib/providers/types";
import { DEPARTMENTS, SENIORITIES } from "@/lib/db/schema/leads";
import { HONESTY_RULES, tryGenerateObject, type Engine } from "./model";

/**
 * Translates a natural-language prospecting request into the structured filter
 * set, e.g. "Find 500 independent automotive businesses in Birmingham and
 * Wolverhampton with 5–50 employees that could benefit from website
 * development and digital marketing."
 *
 * The AI path and the deterministic path produce the same shape, and the result
 * always reports which was used plus what it assumed, so a user can see and
 * correct the machine's reading of their request rather than being surprised
 * by the results.
 */

export interface Interpretation {
  summary: string;
  icp: string;
  assumptions: string[];
  /** Parts of the request that could not be expressed as a filter. */
  unmapped: string[];
  engine: Engine;
}

export interface ParsedSearch {
  filters: ProspectFilters;
  interpretation: Interpretation;
}

const filterSchema = z.object({
  keywords: z.array(z.string()).optional().describe("Free-text terms for name/description matching."),
  industries: z.array(z.string()).optional(),
  subIndustries: z.array(z.string()).optional(),
  countries: z.array(z.string()).optional().describe("ISO-3166 alpha-2 codes, e.g. GB."),
  regions: z.array(z.string()).optional().describe("County, state or named region."),
  cities: z.array(z.string()).optional(),
  postcodePrefixes: z.array(z.string()).optional().describe("Outward-code prefixes, e.g. B, WV."),
  employeeMin: z.number().int().optional(),
  employeeMax: z.number().int().optional(),
  revenueMin: z.number().int().optional(),
  revenueMax: z.number().int().optional(),
  businessModels: z.array(z.enum(["b2b", "b2c", "b2b2c", "marketplace", "nonprofit", "public_sector"])).optional(),
  technologies: z.array(z.string()).optional(),
  excludeTechnologies: z.array(z.string()).optional(),
  hasWebsite: z.boolean().optional(),
  growthSignals: z.array(z.string()).optional(),
  jobTitles: z.array(z.string()).optional(),
  seniorities: z.array(z.enum(SENIORITIES)).optional(),
  departments: z.array(z.enum(DEPARTMENTS)).optional(),
  requireVerifiedEmail: z.boolean().optional(),
  limit: z.number().int().min(1).max(500).optional(),
});

const responseSchema = z.object({
  filters: filterSchema,
  summary: z.string().describe("One sentence: what this search will return."),
  icp: z.string().describe("The ideal customer profile this request implies, in one or two sentences."),
  assumptions: z.array(z.string()).describe("Anything you inferred that the user did not say."),
  unmapped: z.array(z.string()).describe("Parts of the request no filter can express."),
});

/* -------------------------------------------------------------------------- */
/*  Deterministic parser                                                      */
/* -------------------------------------------------------------------------- */

/** UK cities and regions with their postcode areas, used for location parsing. */
const UK_LOCATIONS: { name: string; aliases: string[]; region: string; postcodes: string[] }[] = [
  { name: "Birmingham", aliases: ["brum"], region: "West Midlands", postcodes: ["B"] },
  { name: "Wolverhampton", aliases: [], region: "West Midlands", postcodes: ["WV"] },
  { name: "Coventry", aliases: [], region: "West Midlands", postcodes: ["CV"] },
  { name: "Dudley", aliases: [], region: "West Midlands", postcodes: ["DY"] },
  { name: "Walsall", aliases: [], region: "West Midlands", postcodes: ["WS"] },
  { name: "Tipton", aliases: [], region: "West Midlands", postcodes: ["DY"] },
  { name: "West Bromwich", aliases: [], region: "West Midlands", postcodes: ["B"] },
  { name: "Smethwick", aliases: [], region: "West Midlands", postcodes: ["B"] },
  { name: "Halesowen", aliases: [], region: "West Midlands", postcodes: ["B"] },
  { name: "Stourbridge", aliases: [], region: "West Midlands", postcodes: ["DY"] },
  { name: "Bilston", aliases: [], region: "West Midlands", postcodes: ["WV"] },
  { name: "Solihull", aliases: [], region: "West Midlands", postcodes: ["B"] },
  { name: "Stoke-on-Trent", aliases: ["stoke"], region: "Staffordshire", postcodes: ["ST"] },
  { name: "Telford", aliases: [], region: "Shropshire", postcodes: ["TF"] },
  { name: "Worcester", aliases: [], region: "Worcestershire", postcodes: ["WR"] },
  { name: "Leicester", aliases: [], region: "Leicestershire", postcodes: ["LE"] },
  { name: "Nottingham", aliases: [], region: "Nottinghamshire", postcodes: ["NG"] },
  { name: "Derby", aliases: [], region: "Derbyshire", postcodes: ["DE"] },
  { name: "Manchester", aliases: [], region: "Greater Manchester", postcodes: ["M"] },
  { name: "Liverpool", aliases: [], region: "Merseyside", postcodes: ["L"] },
  { name: "Leeds", aliases: [], region: "West Yorkshire", postcodes: ["LS"] },
  { name: "Sheffield", aliases: [], region: "South Yorkshire", postcodes: ["S"] },
  { name: "Bristol", aliases: [], region: "Avon", postcodes: ["BS"] },
  { name: "London", aliases: [], region: "Greater London", postcodes: ["E", "EC", "N", "NW", "SE", "SW", "W", "WC"] },
  { name: "Glasgow", aliases: [], region: "Scotland", postcodes: ["G"] },
  { name: "Edinburgh", aliases: [], region: "Scotland", postcodes: ["EH"] },
  { name: "Cardiff", aliases: [], region: "Wales", postcodes: ["CF"] },
  { name: "Belfast", aliases: [], region: "Northern Ireland", postcodes: ["BT"] },
  { name: "Newcastle upon Tyne", aliases: ["newcastle"], region: "Tyne and Wear", postcodes: ["NE"] },
];

/** Named regions that expand to a set of cities. */
const UK_REGIONS: Record<string, string[]> = {
  "west midlands": ["Birmingham", "Wolverhampton", "Coventry", "Dudley", "Walsall", "Solihull", "Tipton", "West Bromwich", "Stourbridge"],
  "the midlands": ["Birmingham", "Wolverhampton", "Coventry", "Leicester", "Nottingham", "Derby"],
  midlands: ["Birmingham", "Wolverhampton", "Coventry", "Leicester", "Nottingham", "Derby"],
  "east midlands": ["Leicester", "Nottingham", "Derby"],
  "black country": ["Wolverhampton", "Dudley", "Walsall", "Tipton", "West Bromwich", "Smethwick", "Halesowen", "Stourbridge", "Bilston"],
  "north west": ["Manchester", "Liverpool"],
  yorkshire: ["Leeds", "Sheffield"],
  "south west": ["Bristol"],
  scotland: ["Glasgow", "Edinburgh"],
  wales: ["Cardiff"],
  "northern ireland": ["Belfast"],
};

/** Industry vocabulary: phrases a user types mapped to canonical industries. */
const INDUSTRY_TERMS: { match: RegExp; industry: string; sub?: string }[] = [
  { match: /\b(automotive|garage|mot|car (repair|servic|deal)|vehicle|bodyshop|tyre)\b/i, industry: "Automotive" },
  { match: /\b(accountan|accounting|bookkeep|tax advis|chartered account)\w*\b/i, industry: "Accounting" },
  { match: /\b(solicitor|law firm|legal servic|barrister|conveyanc)\w*\b/i, industry: "Legal Services" },
  { match: /\b(dentist|dental)\b/i, industry: "Healthcare", sub: "Dental" },
  { match: /\b(veterinar|vets?)\b/i, industry: "Healthcare", sub: "Veterinary" },
  { match: /\b(clinic|healthcare|medical practice|physiotherap|chiropract)\w*\b/i, industry: "Healthcare" },
  { match: /\b(construction|builder|building firm|groundwork|civil engineer)\w*\b/i, industry: "Construction" },
  { match: /\b(plumb|heating|hvac|gas engineer|electric(ian|al contract))\w*\b/i, industry: "Trades" },
  { match: /\b(roof|scaffold|landscap|joiner|carpent)\w*\b/i, industry: "Trades" },
  { match: /\b(estate agent|lettings|property manage|surveyor)\w*\b/i, industry: "Property" },
  { match: /\b(recruit|staffing|employment agenc)\w*\b/i, industry: "Recruitment" },
  { match: /\b(manufactur|engineering firm|fabricat|cnc|machining|toolmak)\w*\b/i, industry: "Manufacturing" },
  { match: /\b(logistic|haulage|freight|courier|transport compan)\w*\b/i, industry: "Logistics" },
  { match: /\b(hotels?|hospitality|restaurants?|caf[eé]s?|caterers?|catering|pubs?|bars?)\b/i, industry: "Hospitality" },
  { match: /\b(retail(er|ers)?|shops?|stores?|e-?commerce|online shops?)\b/i, industry: "Retail" },
  { match: /\b(software|saas|tech(nology)? compan|it servic|managed servic|msp)\w*\b/i, industry: "Technology" },
  { match: /\b(marketing agenc|advertising agenc|creative agenc|design agenc)\w*\b/i, industry: "Marketing Services" },
  { match: /\b(financ(e|ial)|mortgage|insurance broker|wealth manage|ifa)\w*\b/i, industry: "Financial Services" },
  { match: /\b(education|school|college|training provider|nurser)\w*\b/i, industry: "Education" },
  { match: /\b(charit|nonprofit|non-profit|not-for-profit)\w*\b/i, industry: "Nonprofit" },
  { match: /\b(cleaning|facilities manage|security service)\w*\b/i, industry: "Facilities" },
  { match: /\b(fitness|gyms?|leisure|salons?|spas?|barbers?|hairdress\w*|beauty)\b/i, industry: "Personal Services" },
  { match: /\b(wholesale|distributor|distribution)\b/i, industry: "Wholesale" },
  { match: /\b(agricultur|farm)\w*\b/i, industry: "Agriculture" },
];

/** Decision-maker vocabulary. */
const TITLE_TERMS: { match: RegExp; titles: string[]; seniorities: string[]; departments?: string[] }[] = [
  { match: /\bmanaging director(s)?\b|\bmd\b/i, titles: ["Managing Director"], seniorities: ["c_level"], departments: ["executive"] },
  { match: /\bowner(s)?\b|\bproprietor(s)?\b|\bsole trader(s)?\b/i, titles: ["Owner", "Proprietor"], seniorities: ["owner"], departments: ["executive"] },
  { match: /\bfounder(s)?\b|\bco-?founder(s)?\b/i, titles: ["Founder"], seniorities: ["founder"], departments: ["executive"] },
  { match: /\bceo(s)?\b|\bchief executive(s)?\b/i, titles: ["CEO"], seniorities: ["c_level"], departments: ["executive"] },
  { match: /\bpartner(s)?\b/i, titles: ["Partner"], seniorities: ["partner"], departments: ["executive"] },
  { match: /\bmarketing (directors?|managers?|leads?|heads?)\b|\bheads? of marketing\b|\bcmo\b/i, titles: ["Marketing Director", "Head of Marketing", "Marketing Manager"], seniorities: ["director", "head", "manager", "c_level"], departments: ["marketing"] },
  { match: /\bsales (directors?|managers?|leads?|heads?)\b|\bheads? of sales\b/i, titles: ["Sales Director", "Head of Sales", "Sales Manager"], seniorities: ["director", "head", "manager"], departments: ["sales"] },
  { match: /\boperations (directors?|managers?)\b|\bheads? of operations\b|\bcoo\b/i, titles: ["Operations Director", "Operations Manager"], seniorities: ["director", "manager", "c_level"], departments: ["operations"] },
  { match: /\b(finance directors?|financial controllers?|cfo|heads? of finance)\b/i, titles: ["Finance Director", "Financial Controller"], seniorities: ["director", "c_level"], departments: ["finance"] },
  { match: /\b(it (directors?|managers?)|cto|heads? of it|technical directors?)\b/i, titles: ["IT Director", "CTO", "IT Manager"], seniorities: ["director", "c_level", "manager"], departments: ["it", "engineering"] },
  { match: /\bdecision[- ]?makers?\b|\bsenior (people|contacts|leaders)\b/i, titles: [], seniorities: ["owner", "founder", "c_level", "partner", "director"], departments: ["executive"] },
];

/** Technology vocabulary. */
const TECH_TERMS: { match: RegExp; tech: string }[] = [
  { match: /\bwordpress\b/i, tech: "WordPress" },
  { match: /\bshopify\b/i, tech: "Shopify" },
  { match: /\bwix\b/i, tech: "Wix" },
  { match: /\bsquarespace\b/i, tech: "Squarespace" },
  { match: /\bmagento\b/i, tech: "Magento" },
  { match: /\bwoocommerce\b/i, tech: "WooCommerce" },
  { match: /\bhubspot\b/i, tech: "HubSpot" },
  { match: /\bsalesforce\b/i, tech: "Salesforce" },
  { match: /\bgoogle analytics\b/i, tech: "Google Analytics" },
  { match: /\bmailchimp\b/i, tech: "Mailchimp" },
  { match: /\bklaviyo\b/i, tech: "Klaviyo" },
];

/** Converts "5-50", "5 to 50", "under 50", "over 10" into bounds. */
function parseEmployeeRange(text: string): { min?: number; max?: number } {
  const between = text.match(/(\d+)\s*(?:-|–|—|to)\s*(\d+)\s*(?:employee|staff|people|head)/i);
  if (between) return { min: Number(between[1]), max: Number(between[2]) };

  const plain = text.match(/(\d+)\s*(?:-|–|—|to)\s*(\d+)\s*$/);
  if (plain && /employee|staff|people|size|head/i.test(text)) {
    return { min: Number(plain[1]), max: Number(plain[2]) };
  }

  const under = text.match(/(?:under|fewer than|less than|up to|below|max(?:imum)? of)\s*(\d+)\s*(?:employee|staff|people|head)?/i);
  const over = text.match(/(?:over|more than|at least|above|min(?:imum)? of)\s*(\d+)\s*(?:employee|staff|people|head)?/i);

  const result: { min?: number; max?: number } = {};
  if (over) result.min = Number(over[1]);
  if (under) result.max = Number(under[1]);
  return result;
}

/** Converts money phrases into revenue bounds, handling k/m suffixes. */
function parseRevenueRange(text: string): { min?: number; max?: number } {
  const scale = (value: string, suffix?: string) => {
    const n = Number(value.replace(/,/g, ""));
    if (!Number.isFinite(n)) return undefined;
    if (!suffix) return n;
    const s = suffix.toLowerCase();
    if (s === "k") return n * 1_000;
    if (s === "m" || s === "mn") return n * 1_000_000;
    if (s === "bn" || s === "b") return n * 1_000_000_000;
    return n;
  };

  const between = text.match(
    /(?:£|\$|€)?\s*([\d,.]+)\s*(k|m|mn|bn|b)?\s*(?:-|–|—|to)\s*(?:£|\$|€)?\s*([\d,.]+)\s*(k|m|mn|bn|b)?\s*(?:turnover|revenue)/i,
  );
  if (between) {
    return { min: scale(between[1], between[2]), max: scale(between[3], between[4]) };
  }

  const over = text.match(/(?:turnover|revenue)[^.]{0,20}?(?:over|above|more than|at least)\s*(?:£|\$|€)?\s*([\d,.]+)\s*(k|m|mn|bn|b)?/i)
    ?? text.match(/(?:over|above|more than|at least)\s*(?:£|\$|€)?\s*([\d,.]+)\s*(k|m|mn|bn|b)?\s*(?:turnover|revenue)/i);
  const under = text.match(/(?:turnover|revenue)[^.]{0,20}?(?:under|below|less than|up to)\s*(?:£|\$|€)?\s*([\d,.]+)\s*(k|m|mn|bn|b)?/i)
    ?? text.match(/(?:under|below|less than|up to)\s*(?:£|\$|€)?\s*([\d,.]+)\s*(k|m|mn|bn|b)?\s*(?:turnover|revenue)/i);

  const result: { min?: number; max?: number } = {};
  if (over) result.min = scale(over[1], over[2]);
  if (under) result.max = scale(under[1], under[2]);
  return result;
}

/** Pulls a requested record count out of phrases like "find 500 ...". */
function parseLimit(text: string): number | undefined {
  const match = text.match(/\b(?:find|get|give me|show me|list|build(?: me)? a list of|i want)\s*(?:up to\s*)?(\d{1,4})\b/i);
  if (match) return Math.min(Number(match[1]), 500);
  const standalone = text.match(/\b(\d{2,4})\s+(?:companies|businesses|firms|prospects|leads|contacts)\b/i);
  if (standalone) return Math.min(Number(standalone[1]), 500);
  return undefined;
}

/**
 * Rule-based parser. Used when no model is configured, and as the source of
 * the baseline the AI result is merged into so that a confidently wrong model
 * cannot silently drop an explicit instruction like a city or a headcount.
 */
export function parseSearchDeterministically(prompt: string): ParsedSearch {
  const text = prompt.trim();
  const lower = text.toLowerCase();
  const assumptions: string[] = [];
  const unmapped: string[] = [];

  /* Technology first, so a product name cannot be read as an industry.
     "not using Shopify" must not make this a retail search, and before this
     masking step it did: the retail pattern matched the "shop" inside
     "Shopify". Known technology names are blanked out of the text that the
     industry scan then reads. */
  const technologies = new Set<string>();
  const excludeTechnologies = new Set<string>();
  let industryText = text;

  for (const term of TECH_TERMS) {
    if (!term.match.test(text)) continue;
    const negated = new RegExp(
      `(?:not|without|no|avoid|excluding|except)\\s+(?:\\w+\\s+){0,2}${term.tech}`,
      "i",
    ).test(text);
    if (negated) excludeTechnologies.add(term.tech);
    else technologies.add(term.tech);
    industryText = industryText.replace(new RegExp(term.tech, "gi"), " ");
  }

  /* Industry */
  const industries = new Set<string>();
  const subIndustries = new Set<string>();
  for (const term of INDUSTRY_TERMS) {
    if (term.match.test(industryText)) {
      industries.add(term.industry);
      if (term.sub) subIndustries.add(term.sub);
    }
  }

  /* Location */
  const cities = new Set<string>();
  const regions = new Set<string>();
  const postcodePrefixes = new Set<string>();

  // Longest region name first, so "west midlands" is not also matched as
  // "midlands" and silently widened to the whole of the Midlands.
  const matchedRegionNames: string[] = [];
  for (const [regionName, regionCities] of Object.entries(UK_REGIONS).sort(
    (a, b) => b[0].length - a[0].length,
  )) {
    if (!lower.includes(regionName)) continue;
    if (matchedRegionNames.some((already) => already.includes(regionName))) continue;
    matchedRegionNames.push(regionName);
    regionCities.forEach((c) => cities.add(c));
    assumptions.push(
      `Read "${regionName}" as ${regionCities.join(", ")}. Adjust the city filter if you meant a different area.`,
    );
  }
  for (const location of UK_LOCATIONS) {
    const names = [location.name, ...location.aliases];
    if (names.some((n) => new RegExp(`\\b${n.replace(/[-\s]/g, "[-\\s]")}\\b`, "i").test(text))) {
      cities.add(location.name);
      regions.add(location.region);
      location.postcodes.forEach((p) => postcodePrefixes.add(p));
    }
  }

  const countries = new Set<string>();
  if (/\b(uk|united kingdom|britain|british|england|english|scotland|wales|northern ireland)\b/i.test(text) || cities.size) {
    countries.add("GB");
  }
  if (/\b(ireland|irish|republic of ireland)\b/i.test(text)) countries.add("IE");
  if (/\b(usa|united states|america|american)\b/i.test(text)) countries.add("US");

  /* Size and revenue */
  const employees = parseEmployeeRange(text);
  const revenue = parseRevenueRange(text);

  /* Decision-makers */
  const jobTitles = new Set<string>();
  const seniorities = new Set<string>();
  const departments = new Set<string>();
  for (const term of TITLE_TERMS) {
    if (term.match.test(text)) {
      term.titles.forEach((t) => jobTitles.add(t));
      term.seniorities.forEach((s) => seniorities.add(s));
      term.departments?.forEach((d) => departments.add(d));
    }
  }

  /* "Independent" is a meaningful qualifier in UK SME prospecting: it means
     not part of a chain or group. There is no direct filter for it, so it is
     reported as unmapped rather than quietly ignored or faked. */
  if (/\bindependent(ly owned)?\b/i.test(text)) {
    unmapped.push(
      'Independent ownership ("not part of a chain or group") has no direct filter. A small headcount cap is the closest proxy; review results by hand.',
    );
    if (employees.max === undefined) {
      employees.max = 50;
      assumptions.push("Capped at 50 employees as a proxy for independently owned businesses.");
    }
  }

  /* Growth signals */
  const growthSignals = new Set<string>();
  if (/\b(hiring|recruiting|growing|expand)\w*\b/i.test(text)) growthSignals.add("hiring");
  if (/\b(funding|raised|investment|series [a-d])\b/i.test(text)) growthSignals.add("funding");
  if (/\b(new (office|site|branch|location)|opened)\b/i.test(text)) growthSignals.add("expansion");

  /* Needs-based phrasing: "could benefit from website development" describes
     the seller's offer, not a property of the prospect. It is kept as a
     keyword hint and surfaced as unmapped so the user is not misled into
     thinking the database was filtered on a need it cannot see. */
  const needsMatch = text.match(
    /\b(?:could benefit from|need|needs|needing|looking for|want|require[sd]?)\s+([^.,;]{3,80})/i,
  );
  if (needsMatch) {
    const phrase = needsMatch[1].trim();
    // "I need the operations directors" is a request for contacts, not a
    // description of what the seller offers — it has already been turned into
    // a job-title filter above, so it must not be reported as unmappable.
    const isContactRequest =
      TITLE_TERMS.some((t) => t.match.test(phrase)) ||
      /\b(contacts?|emails?|phone numbers?|decision[- ]?makers?|details)\b/i.test(phrase);
    if (!isContactRequest) {
      unmapped.push(
        `"${phrase}" describes what you sell, not something a database can filter on. It is used to pick the offer and to rank fit, not to narrow the search.`,
      );
    }
  }

  if (/\bwebsite\b/i.test(text) && !/\bno website\b/i.test(text)) {
    // Not asserted as a filter: a business "that could benefit from web work"
    // may well have no website at all.
  }
  if (/\b(no website|without a website|haven'?t got a website)\b/i.test(text)) {
    unmapped.push("Absence of a website cannot be filtered at the database level; run AI Research to confirm it.");
  }

  const limit = parseLimit(text);
  if (!limit) assumptions.push("No count given, so the first 50 matches are returned.");

  const filters: ProspectFilters = {
    industries: industries.size ? [...industries] : undefined,
    subIndustries: subIndustries.size ? [...subIndustries] : undefined,
    countries: countries.size ? [...countries] : undefined,
    regions: regions.size ? [...regions] : undefined,
    cities: cities.size ? [...cities] : undefined,
    postcodePrefixes: postcodePrefixes.size ? [...postcodePrefixes] : undefined,
    employeeMin: employees.min,
    employeeMax: employees.max,
    revenueMin: revenue.min,
    revenueMax: revenue.max,
    technologies: technologies.size ? [...technologies] : undefined,
    excludeTechnologies: excludeTechnologies.size ? [...excludeTechnologies] : undefined,
    growthSignals: growthSignals.size ? [...growthSignals] : undefined,
    jobTitles: jobTitles.size ? [...jobTitles] : undefined,
    seniorities: seniorities.size ? ([...seniorities] as ProspectFilters["seniorities"]) : undefined,
    departments: departments.size ? ([...departments] as ProspectFilters["departments"]) : undefined,
    contactMatchMode: "any",
    excludeCustomers: true,
    limit: limit ?? 50,
  };

  if (jobTitles.size || seniorities.size) {
    assumptions.push(
      `Matching anyone whose title, seniority or department fits (${[...jobTitles, ...seniorities].join(", ")}), rather than requiring all three. Switch the filter panel to "match all criteria" to narrow it.`,
    );
  }

  const parts: string[] = [];
  if (filters.industries?.length) parts.push(filters.industries.join(" / ").toLowerCase() + " businesses");
  else parts.push("businesses");
  if (filters.cities?.length) parts.push(`in ${filters.cities.join(", ")}`);
  if (filters.employeeMin !== undefined || filters.employeeMax !== undefined) {
    parts.push(`with ${filters.employeeMin ?? 1}–${filters.employeeMax ?? "any"} employees`);
  }
  let summary = `Searching for ${parts.join(" ")}`;
  if (filters.jobTitles?.length) summary += `, targeting ${filters.jobTitles.join(", ")}`;
  else if (filters.seniorities?.length) summary += `, targeting ${filters.seniorities.join(", ")} contacts`;

  return {
    filters,
    interpretation: {
      summary: `${summary}.`,
      icp:
        filters.industries?.length || filters.cities?.length
          ? `${filters.industries?.join(", ") ?? "Any industry"} businesses${filters.cities?.length ? ` in ${filters.cities.join(", ")}` : ""}${
              filters.employeeMax ? ` of up to ${filters.employeeMax} staff` : ""
            }.`
          : "No ideal customer profile could be derived from this request — add an industry or a location.",
      assumptions,
      unmapped,
      engine: "deterministic",
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  AI parser                                                                 */
/* -------------------------------------------------------------------------- */

const SYSTEM = `
You turn a salesperson's plain-English prospecting request into structured database filters
for a UK-centred B2B prospecting tool.

${HONESTY_RULES}

Additional rules for this task:
- Only emit a filter the user's words support. Do not add industries, locations or titles
  they did not ask for.
- A phrase describing what the SELLER offers ("could benefit from web design", "needs SEO")
  is NOT a filter on the prospect. Put it in "unmapped" and explain why.
- "Independent", "family-run", "owner-managed" are not database fields. Put them in
  "unmapped"; a headcount cap is the nearest proxy and should be listed as an assumption.
- UK locations: give both the city and its postcode outward-code prefix
  (Birmingham -> B, Wolverhampton -> WV).
- Countries must be ISO-3166 alpha-2.
- If the user asks for a number of records, set "limit" to it, capped at 500.
- Put every inference you made in "assumptions". Be specific, not decorative.
`.trim();

/**
 * Parses a request with the model, falling back to rules. The deterministic
 * result is used as a floor: any city, industry, title, headcount or limit the
 * rules found and the model missed is restored, with the restoration noted.
 */
export async function parseSearch(prompt: string): Promise<ParsedSearch> {
  const baseline = parseSearchDeterministically(prompt);

  const ai = await tryGenerateObject({
    schema: responseSchema,
    system: SYSTEM,
    prompt: `Prospecting request:\n"""\n${prompt}\n"""`,
  });

  if (!ai) return baseline;

  const merged: ProspectFilters = {
    ...baseline.filters,
    ...Object.fromEntries(Object.entries(ai.filters).filter(([, v]) => v !== undefined && v !== null)),
  } as ProspectFilters;

  const restored: string[] = [];
  const restoreList = (
    key: "cities" | "industries" | "jobTitles" | "postcodePrefixes" | "countries",
  ) => {
    const base = baseline.filters[key];
    if (!base?.length) return;
    const current = new Set(merged[key] ?? []);
    const missing = base.filter((v) => !current.has(v));
    if (missing.length) {
      merged[key] = [...(merged[key] ?? []), ...missing];
      restored.push(`${key}: ${missing.join(", ")}`);
    }
  };
  restoreList("cities");
  restoreList("industries");
  restoreList("jobTitles");
  restoreList("postcodePrefixes");
  restoreList("countries");

  if (baseline.filters.employeeMax !== undefined && merged.employeeMax === undefined) {
    merged.employeeMax = baseline.filters.employeeMax;
    restored.push(`employeeMax: ${baseline.filters.employeeMax}`);
  }
  if (baseline.filters.employeeMin !== undefined && merged.employeeMin === undefined) {
    merged.employeeMin = baseline.filters.employeeMin;
    restored.push(`employeeMin: ${baseline.filters.employeeMin}`);
  }
  if (merged.limit === undefined) merged.limit = baseline.filters.limit;
  if (merged.excludeCustomers === undefined) merged.excludeCustomers = true;
  if (merged.contactMatchMode === undefined) merged.contactMatchMode = "any";

  return {
    filters: merged,
    interpretation: {
      summary: ai.summary,
      icp: ai.icp,
      assumptions: [
        ...ai.assumptions,
        ...(restored.length
          ? [`Restored criteria the rules found in your wording but the model omitted — ${restored.join("; ")}.`]
          : []),
      ],
      unmapped: [...new Set([...ai.unmapped, ...baseline.interpretation.unmapped])],
      engine: "ai",
    },
  };
}
