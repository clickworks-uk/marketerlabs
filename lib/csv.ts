/**
 * CSV parsing and writing to RFC 4180, with the quirks real exports actually
 * contain: a UTF-8 BOM, CRLF endings, quoted fields with embedded commas,
 * newlines and doubled quotes.
 */

export interface ParsedCsv {
  headers: string[];
  rows: Record<string, string>[];
  /** Rows whose field count did not match the header, with the reason. */
  problems: { line: number; detail: string }[];
}

export function parseCsv(input: string): ParsedCsv {
  const text = input.replace(/^﻿/, "");
  const records: string[][] = [];
  let field = "";
  let record: string[] = [];
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];

    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      record.push(field);
      field = "";
    } else if (char === "\r") {
      // Swallow; the \n that follows ends the record.
    } else if (char === "\n") {
      record.push(field);
      records.push(record);
      record = [];
      field = "";
    } else {
      field += char;
    }
  }

  if (field !== "" || record.length) {
    record.push(field);
    records.push(record);
  }

  const nonEmpty = records.filter((r) => r.some((f) => f.trim() !== ""));
  if (!nonEmpty.length) return { headers: [], rows: [], problems: [] };

  const headers = nonEmpty[0].map((h) => h.trim());
  const rows: Record<string, string>[] = [];
  const problems: { line: number; detail: string }[] = [];

  for (let i = 1; i < nonEmpty.length; i += 1) {
    const values = nonEmpty[i];
    if (values.length !== headers.length) {
      problems.push({
        line: i + 1,
        detail: `Expected ${headers.length} fields but found ${values.length}. The row was read as far as possible.`,
      });
    }
    const row: Record<string, string> = {};
    headers.forEach((header, index) => {
      row[header] = (values[index] ?? "").trim();
    });
    rows.push(row);
  }

  return { headers, rows, problems };
}

/** Quotes a field only where it must be, so exports stay readable. */
function escapeField(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows: Record<string, unknown>[], columns?: string[]): string {
  if (!rows.length) return columns?.length ? `${columns.join(",")}\r\n` : "";
  const headers = columns ?? [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const lines = [headers.join(",")];
  for (const row of rows) {
    lines.push(headers.map((h) => escapeField(row[h])).join(","));
  }
  // A BOM so Excel opens UTF-8 exports correctly, which it otherwise does not.
  return `﻿${lines.join("\r\n")}\r\n`;
}

/**
 * Maps the column names found in a real-world CSV onto our field names.
 * Matching is loose because every CRM exports these with different labels.
 */
const COLUMN_ALIASES: Record<string, string[]> = {
  companyName: ["company", "company name", "organisation", "organization", "account", "account name", "business", "business name", "name"],
  website: ["website", "web site", "url", "domain", "company domain", "website url", "company website"],
  firstName: ["first name", "firstname", "forename", "given name", "first"],
  lastName: ["last name", "lastname", "surname", "family name", "last"],
  fullName: ["full name", "fullname", "contact name", "contact", "person"],
  jobTitle: ["job title", "jobtitle", "title", "position", "role"],
  email: ["email", "e-mail", "email address", "work email", "business email", "primary email"],
  phone: ["phone", "telephone", "phone number", "mobile", "direct dial", "tel", "contact number"],
  linkedinUrl: ["linkedin", "linkedin url", "linkedin profile", "li url"],
  industry: ["industry", "sector", "vertical", "sic", "industry name"],
  city: ["city", "town", "locality"],
  region: ["region", "county", "state", "province", "area"],
  postcode: ["postcode", "post code", "zip", "zip code", "postal code"],
  country: ["country", "country code", "nation"],
  employeeCount: ["employees", "employee count", "headcount", "staff", "number of employees", "company size"],
};

export interface ColumnMapping {
  /** Our field name -> the CSV header it was found under. */
  mapped: Record<string, string>;
  /** CSV headers that were not recognised. */
  unmapped: string[];
}

export function inferColumnMapping(headers: string[]): ColumnMapping {
  const mapped: Record<string, string> = {};
  const used = new Set<string>();

  for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) {
    const match = headers.find((header) => {
      if (used.has(header)) return false;
      const normalised = header.toLowerCase().replace(/[_-]+/g, " ").trim();
      return aliases.includes(normalised);
    });
    if (match) {
      mapped[field] = match;
      used.add(match);
    }
  }

  // Looser second pass for anything still unmatched, e.g. "Work Email Address".
  for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) {
    if (mapped[field]) continue;
    const match = headers.find((header) => {
      if (used.has(header)) return false;
      const normalised = header.toLowerCase().replace(/[_-]+/g, " ").trim();
      return aliases.some((alias) => normalised.includes(alias));
    });
    if (match) {
      mapped[field] = match;
      used.add(match);
    }
  }

  return { mapped, unmapped: headers.filter((h) => !used.has(h)) };
}

/** Splits "Jane Smith" into parts where only a full name was supplied. */
export function splitFullName(full: string): { firstName?: string; lastName?: string } {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return {};
  if (parts.length === 1) return { firstName: parts[0] };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}
