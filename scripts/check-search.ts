/**
 * Checks the natural-language prospecting parser, rules only.
 *
 * The parser must work with no model configured, so these cases exercise the
 * deterministic path exclusively.
 */
import { parseSearchDeterministically } from "@/lib/ai/nl-search";

interface Expectation {
  prompt: string;
  cities?: string[];
  industries?: string[];
  employeeMin?: number;
  employeeMax?: number;
  revenueMin?: number;
  jobTitles?: string[];
  technologies?: string[];
  excludeTechnologies?: string[];
  limit?: number;
  /** Substrings that must appear somewhere in the "could not map" list. */
  unmappedContains?: string[];
  /** Filters that must NOT be set, to catch over-eager matching. */
  notIndustries?: string[];
}

const CASES: Expectation[] = [
  {
    prompt:
      "Find 500 independent automotive businesses in Birmingham and Wolverhampton with 5-50 employees that could benefit from website development and digital marketing.",
    cities: ["Birmingham", "Wolverhampton"],
    industries: ["Automotive"],
    employeeMin: 5,
    employeeMax: 50,
    limit: 500,
    unmappedContains: ["Independent ownership", "website development"],
  },
  {
    prompt: "Find accounting firms in the Midlands with 10-100 employees and identify their managing directors.",
    industries: ["Accounting"],
    employeeMin: 10,
    employeeMax: 100,
    jobTitles: ["Managing Director"],
  },
  {
    prompt: "Show me 200 manufacturing companies in the West Midlands over 20 employees with turnover over £2m, I need the operations directors",
    industries: ["Manufacturing"],
    employeeMin: 20,
    revenueMin: 2_000_000,
    jobTitles: ["Operations Director", "Operations Manager"],
    limit: 200,
  },
  {
    prompt: "dental practices in Leeds and Sheffield using WordPress, owners only",
    cities: ["Leeds", "Sheffield"],
    industries: ["Healthcare"],
    technologies: ["WordPress"],
    jobTitles: ["Owner", "Proprietor"],
  },
  {
    // "Shopify" must not be read as the retail industry via the word "shop".
    prompt: "companies in Dudley not using Shopify",
    cities: ["Dudley"],
    excludeTechnologies: ["Shopify"],
    notIndustries: ["Retail"],
  },
  {
    // "public sector" must not be read as Hospitality via the word "pub".
    prompt: "public sector organisations in Coventry",
    cities: ["Coventry"],
    notIndustries: ["Hospitality"],
  },
];

let passed = 0;
const failures: string[] = [];

const arrayHas = (actual: string[] | undefined, expected: string[]): boolean =>
  expected.every((value) => (actual ?? []).includes(value));

for (const expectation of CASES) {
  const { filters, interpretation } = parseSearchDeterministically(expectation.prompt);
  const problems: string[] = [];

  if (expectation.cities && !arrayHas(filters.cities, expectation.cities)) {
    problems.push(`cities: expected ${expectation.cities.join(", ")}, got ${filters.cities?.join(", ") ?? "none"}`);
  }
  if (expectation.industries && !arrayHas(filters.industries, expectation.industries)) {
    problems.push(`industries: expected ${expectation.industries.join(", ")}, got ${filters.industries?.join(", ") ?? "none"}`);
  }
  if (expectation.notIndustries) {
    const wrong = expectation.notIndustries.filter((i) => filters.industries?.includes(i));
    if (wrong.length) problems.push(`industries wrongly included: ${wrong.join(", ")}`);
  }
  if (expectation.employeeMin !== undefined && filters.employeeMin !== expectation.employeeMin) {
    problems.push(`employeeMin: expected ${expectation.employeeMin}, got ${filters.employeeMin}`);
  }
  if (expectation.employeeMax !== undefined && filters.employeeMax !== expectation.employeeMax) {
    problems.push(`employeeMax: expected ${expectation.employeeMax}, got ${filters.employeeMax}`);
  }
  if (expectation.revenueMin !== undefined && filters.revenueMin !== expectation.revenueMin) {
    problems.push(`revenueMin: expected ${expectation.revenueMin}, got ${filters.revenueMin}`);
  }
  if (expectation.jobTitles && !arrayHas(filters.jobTitles, expectation.jobTitles)) {
    problems.push(`jobTitles: expected ${expectation.jobTitles.join(", ")}, got ${filters.jobTitles?.join(", ") ?? "none"}`);
  }
  if (expectation.technologies && !arrayHas(filters.technologies, expectation.technologies)) {
    problems.push(`technologies: expected ${expectation.technologies.join(", ")}, got ${filters.technologies?.join(", ") ?? "none"}`);
  }
  if (expectation.excludeTechnologies && !arrayHas(filters.excludeTechnologies, expectation.excludeTechnologies)) {
    problems.push(`excludeTechnologies: expected ${expectation.excludeTechnologies.join(", ")}, got ${filters.excludeTechnologies?.join(", ") ?? "none"}`);
  }
  if (expectation.limit !== undefined && filters.limit !== expectation.limit) {
    problems.push(`limit: expected ${expectation.limit}, got ${filters.limit}`);
  }
  for (const fragment of expectation.unmappedContains ?? []) {
    if (!interpretation.unmapped.some((u) => u.includes(fragment))) {
      problems.push(`"could not map" should mention "${fragment}"`);
    }
  }

  if (problems.length) failures.push(`  "${expectation.prompt.slice(0, 64)}…"\n      ${problems.join("\n      ")}`);
  else passed += 1;
}

console.log(`${passed}/${CASES.length} prompts parsed correctly.`);
if (failures.length) {
  console.log(`\n${failures.length} failure(s):`);
  failures.forEach((f) => console.log(f));
  process.exit(1);
}
console.log("Seller-offer phrases and unmappable criteria are reported rather than silently dropped.");
