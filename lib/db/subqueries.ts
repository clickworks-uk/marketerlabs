import { sql, type SQL } from "drizzle-orm";

/**
 * Correlated sub-selects, for use inside a `.select({ ... })` projection.
 *
 * These spell the outer table's name out in full rather than interpolating the
 * Drizzle column, and that is deliberate. Inside a SELECT projection Drizzle
 * renders an interpolated column unqualified — `${companies.id}` becomes a bare
 * `"id"` — and Postgres then resolves that against the sub-query's own table if
 * it happens to have an `id` column too. The query does not fail; it quietly
 * compares a row to itself and returns zero for every record.
 *
 * (Drizzle qualifies correctly in WHERE and ORDER BY, so only projections need
 * this treatment.)
 */

const int = (query: string): SQL<number> => sql.raw(`(${query})`) as unknown as SQL<number>;

/** Contacts held at a company, excluding erased records. */
export const contactCountForCompany = (): SQL<number> =>
  int("select count(*)::int from contacts c where c.company_id = companies.id and c.is_erased = false");

/** Whether a company has a completed research profile. */
export const companyHasResearch = (): SQL<boolean> =>
  sql.raw(
    "exists (select 1 from research_profiles rp where rp.company_id = companies.id and rp.status = 'completed')",
  ) as unknown as SQL<boolean>;

/** Evidenced research observations recorded for a company. */
export const observationCountForCompany = (): SQL<number> =>
  int(
    `select count(*)::int from research_findings f
       join research_profiles p on p.id = f.profile_id
      where p.company_id = companies.id and f.kind = 'observation'`,
  );

export const dealCountForCompany = (): SQL<number> =>
  int("select count(*)::int from deals d where d.company_id = companies.id");

export const openDealValueForCompany = (): SQL<number> =>
  int(
    "select coalesce(sum(d.value),0)::int from deals d where d.company_id = companies.id and d.stage not in ('won','lost')",
  );

export const openThreadCountForCompany = (): SQL<number> =>
  int("select count(*)::int from threads t where t.company_id = companies.id and t.state = 'open'");

export const lastActivityForCompany = (): SQL<Date | null> =>
  sql.raw("(select max(a.occurred_at) from activities a where a.company_id = companies.id)") as unknown as SQL<Date | null>;

/** Members of a prospect list. */
export const memberCountForList = (): SQL<number> =>
  int("select count(*)::int from prospect_list_members m where m.list_id = prospect_lists.id");

/** List members who can actually be emailed right now. */
export const contactableCountForList = (): SQL<number> =>
  int(
    `select count(*)::int from prospect_list_members m
       join contacts c on c.id = m.contact_id
      where m.list_id = prospect_lists.id
        and c.is_suppressed = false and c.is_erased = false and c.email is not null`,
  );

export const entryCountForExclusionList = (): SQL<number> =>
  int("select count(*)::int from exclusion_entries e where e.list_id = exclusion_lists.id");

/* --- Campaigns --- */

export const enrolledCountForCampaign = (): SQL<number> =>
  int("select count(*)::int from campaign_prospects p where p.campaign_id = campaigns.id");

export const activeCountForCampaign = (): SQL<number> =>
  int(
    "select count(*)::int from campaign_prospects p where p.campaign_id = campaigns.id and p.status in ('pending','active')",
  );

export const skippedCountForCampaign = (): SQL<number> =>
  int("select count(*)::int from campaign_prospects p where p.campaign_id = campaigns.id and p.status = 'skipped'");

export const sentCountForCampaign = (): SQL<number> =>
  int(
    "select count(*)::int from messages m where m.campaign_id = campaigns.id and m.direction = 'outbound' and m.status in ('sent','delivered')",
  );

export const replyCountForCampaign = (): SQL<number> =>
  int("select count(*)::int from messages m where m.campaign_id = campaigns.id and m.direction = 'inbound'");

export const stepCountForCampaign = (): SQL<number> =>
  int("select count(*)::int from campaign_steps s where s.campaign_id = campaigns.id");
