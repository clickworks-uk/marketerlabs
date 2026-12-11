import Link from "next/link";
import { requireSession } from "@/lib/services/session";
import { keywordDataAvailability, keywords, sites } from "@/lib/services/seo";
import { setKeywordTargetAction, deleteKeywordAction } from "@/app/actions";
import { AddKeyword } from "../seo-client";
import {
  Badge,
  Card,
  CardHeader,
  Empty,
  Notice,
  PageHeader,
  Stat,
  TableWrap,
  Td,
  Th,
  buttonClass,
  inputClass,
} from "@/components/ui";
import { formatDate, formatNumber, humanise } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function KeywordsPage() {
  const session = await requireSession();
  const org = session.organisationId;

  const [{ withData, withoutData }, availability, siteRows] = await Promise.all([
    keywords(org),
    keywordDataAvailability(org),
    sites(org),
  ]);

  const total = withData.length + withoutData.length;

  return (
    <>
      <PageHeader
        eyebrow="SEO"
        title="Keywords"
        description="The terms you want to be found for. Recording a term costs nothing and is yours. Knowing how many people search it, and where you currently rank, is a licensed product."
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Stat label="Terms tracked" value={formatNumber(total)} />
        <Stat
          label="With figures"
          value={formatNumber(withData.length)}
          sub={availability.connected ? `From ${availability.providerName}` : "None, no provider connected"}
        />
        <Stat
          label="Targeted at a page"
          value={formatNumber([...withData, ...withoutData].filter((k) => k.targetUrl).length)}
          sub="Counted from your own records"
        />
      </div>

      {!availability.connected ? (
        <Notice tone="info" title="Volume, difficulty and position are blank, and will stay blank">
          {availability.explanation}{" "}
          <Link href="/settings/integrations" className="font-medium text-accent underline">
            Integrations
          </Link>
          {availability.supported.length === 0 ? (
            <>
              {" "}
              No adapter has been written yet either, so connecting one is a development step as well as a
              commercial one. That is stated plainly rather than left as an empty dropdown that never works.
            </>
          ) : null}
        </Notice>
      ) : null}

      <Card className="mt-4">
        <CardHeader title="Track a term" />
        <AddKeyword
          sites={siteRows.map((s) => ({ id: s.id, origin: s.origin }))}
          providerConnected={availability.connected}
        />
      </Card>

      {withData.length ? (
        <Card className="mt-4">
          <CardHeader
            title={`With figures · ${formatNumber(withData.length)}`}
            description="Sorted by search volume."
          />
          <TableWrap>
            <thead>
              <tr>
                <Th>Term</Th>
                <Th align="right">Volume</Th>
                <Th align="right">Difficulty</Th>
                <Th align="right">Position</Th>
                <Th>Source</Th>
              </tr>
            </thead>
            <tbody>
              {withData.map((k) => (
                <tr key={k.id} className="border-t border-line">
                  <Td>
                    <span className="text-[13px] font-medium">{k.term}</span>
                    <p className="text-[11.5px] text-muted">
                      {humanise(k.intent)} · {k.market}
                    </p>
                  </Td>
                  <Td align="right">
                    <span className="tnum text-[13px]">
                      {k.searchVolume === null ? "—" : formatNumber(k.searchVolume)}
                    </span>
                  </Td>
                  <Td align="right">
                    <span className="tnum text-[13px]">{k.difficulty === null ? "—" : Math.round(k.difficulty)}</span>
                  </Td>
                  <Td align="right">
                    {k.latestPosition === null ? (
                      <span className="text-[12px] text-faint" title="Not found in the range the provider checked. This is not position zero.">
                        not found
                      </span>
                    ) : (
                      <span className="tnum text-[13px] font-semibold">{k.latestPosition}</span>
                    )}
                  </Td>
                  <Td>
                    <span className="text-[11.5px] text-muted">
                      {k.volumeSource ?? k.rankingProvider ?? "—"}
                      {k.volumeRetrievedAt ? ` · ${formatDate(k.volumeRetrievedAt)}` : ""}
                    </span>
                  </Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        </Card>
      ) : null}

      <Card className="mt-4">
        <CardHeader
          title={
            withData.length
              ? `Nothing known beyond the term · ${formatNumber(withoutData.length)}`
              : `Tracked terms · ${formatNumber(withoutData.length)}`
          }
          description={
            withoutData.length
              ? "Kept in their own list rather than sorted to the bottom. An unknown search volume is not a low one, and these should not drift down a page as though they mattered least."
              : undefined
          }
        />
        {withoutData.length ? (
          <TableWrap>
            <thead>
              <tr>
                <Th>Term</Th>
                <Th>Intent</Th>
                <Th>Page meant to rank</Th>
                <Th align="right"></Th>
              </tr>
            </thead>
            <tbody>
              {withoutData.map((k) => (
                <tr key={k.id} className="border-t border-line align-top">
                  <Td>
                    <span className="text-[13px] font-medium">{k.term}</span>
                    <p className="text-[11px] text-faint">{k.market}</p>
                  </Td>
                  <Td>
                    <Badge tone="neutral">{humanise(k.intent)}</Badge>
                  </Td>
                  <Td>
                    <form action={setKeywordTargetAction} className="flex items-center gap-1.5">
                      <input type="hidden" name="keywordId" value={k.id} />
                      <input
                        name="targetUrl"
                        defaultValue={k.targetUrl ?? ""}
                        placeholder="https://"
                        className={`${inputClass} py-1 text-[12px]`}
                      />
                      <button type="submit" className={buttonClass("ghost", "text-[12px]")}>
                        Set
                      </button>
                    </form>
                  </Td>
                  <Td align="right">
                    <form action={deleteKeywordAction}>
                      <input type="hidden" name="keywordId" value={k.id} />
                      <button type="submit" className={buttonClass("ghost", "text-[12px]")}>
                        Remove
                      </button>
                    </form>
                  </Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        ) : (
          <Empty
            title="No terms tracked"
            detail="Add the terms you want to be found for. They are useful on their own: the audit can tell you which pages no term points at, and which terms have no page, without any external data."
          />
        )}
      </Card>
    </>
  );
}
