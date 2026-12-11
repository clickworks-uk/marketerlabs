/**
 * Checks the controls SEO Intelligence exists to enforce.
 *
 * The central one: a finding is only ever made about a page that was actually
 * read. The sibling mistake — reporting a missing SPF record when the DNS
 * lookup had failed — is already fixed elsewhere in this product, and the
 * same error here would tell someone their pages have no titles when the
 * truth is that a firewall blocked the crawler.
 *
 * The crawler is exercised against a real HTTP server started by this script
 * rather than against mocks, because the behaviour under test is what it does
 * with actual responses, redirects and an actual robots.txt.
 */
import { createServer, type Server } from "node:http";
import { auditPage, readPage, summarise, THIN_CONTENT_UNDER } from "@/lib/seo/audit";
import { crawlSite } from "@/lib/seo/crawl";
import { SUPPORTED_KEYWORD_PROVIDERS, noProviderExplanation } from "@/lib/seo/providers";

const GOOD_PAGE = `<!doctype html><html><head>
<title>A perfectly ordinary page about website timelines</title>
<meta name="description" content="How long a website takes, what makes it slow, and what you can do to speed it up. Written for owner-managed businesses.">
<link rel="canonical" href="http://127.0.0.1:PORT/good">
</head><body><h1>How long a website takes</h1>
<p>${"Discovery is usually the slow part of a website project and content is the usual bottleneck. ".repeat(40)}</p>
<img src="/a.png" alt="A diagram"><a href="/second">Second</a><a href="https://example.com/out">Out</a>
</body></html>`;

const BAD_PAGE = `<!doctype html><html><head>
<meta name="robots" content="noindex">
</head><body><h1>One</h1><h1>Two</h1><p>Short.</p><img src="/b.png"></body></html>`;

function startServer(port: number, robots: string): Promise<Server> {
  const server = createServer((req, res) => {
    const url = req.url ?? "/";
    if (url === "/robots.txt") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(robots);
    } else if (url === "/" || url === "/good") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(GOOD_PAGE.replace(/PORT/g, String(port)));
    } else if (url === "/second") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(BAD_PAGE);
    } else if (url === "/old") {
      res.writeHead(301, { location: "/good" });
      res.end();
    } else if (url === "/private/secret") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<html><body>should never be read</body></html>");
    } else {
      res.writeHead(404, { "content-type": "text/html" });
      res.end("<html><body>Not found</body></html>");
    }
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

const close = (s: Server) => new Promise<void>((r) => s.close(() => r()));

async function main() {
  const failures: string[] = [];

  /* 1. A normal crawl reads pages, honours robots.txt and finds real faults. */
  const port = 39_117;
  const server = await startServer(port, "User-agent: *\nDisallow: /private\n");
  try {
    const origin = `http://127.0.0.1:${port}`;
    const crawl = await crawlSite({ origin, maxPages: 10, timeoutMs: 5_000 });

    if (crawl.outcome !== "completed") {
      failures.push(`a reachable site crawled as "${crawl.outcome}": ${crawl.outcomeDetail}`);
    }
    if (!crawl.disallowedPaths.includes("/private")) {
      failures.push("robots.txt disallow was not recorded");
    }
    if (crawl.pages.some((p) => p.url.includes("/private"))) {
      failures.push("the crawler read a path robots.txt disallowed");
    }

    const audited = crawl.pages.map((p) => {
      const facts = readPage(p, origin);
      return { facts, findings: auditPage(facts) };
    });

    const good = audited.find((a) => a.facts.url.endsWith("/"));
    if (!good) failures.push("the home page was not crawled");
    else {
      if (!good.facts.wasRead) failures.push("a page that returned 200 was recorded as unread");
      if (good.facts.title === undefined) failures.push("a title present in the HTML was not read");
      if ((good.facts.wordCount ?? 0) < THIN_CONTENT_UNDER) {
        failures.push(`word count came out too low: ${good.facts.wordCount}`);
      }
      for (const kind of ["title_missing", "description_missing", "h1_missing", "canonical_missing", "thin_content"]) {
        if (good.findings.some((f) => f.kind === kind)) {
          failures.push(`a well-formed page was flagged "${kind}"`);
        }
      }
      if (good.facts.externalLinks !== 1) {
        failures.push(`external links miscounted: ${good.facts.externalLinks}`);
      }
    }

    const bad = audited.find((a) => a.facts.url.endsWith("/second"));
    if (!bad) failures.push("a linked page was not followed");
    else {
      for (const kind of ["title_missing", "description_missing", "h1_multiple", "noindex", "images_without_alt", "thin_content"]) {
        if (!bad.findings.some((f) => f.kind === kind)) {
          failures.push(`a page with that fault was not flagged "${kind}"`);
        }
      }
      /* Every finding shows the observation it rests on. */
      for (const f of bad.findings) {
        if (!f.measured) failures.push(`finding "${f.kind}" carried no measurement`);
      }
    }

    const summary = summarise(audited);
    if (summary.pagesRead !== crawl.pages.length) {
      failures.push("pages that were read were not all counted as read");
    }
  } finally {
    await close(server);
  }

  /*
   * 2. A site that cannot be reached produces no on-page findings at all.
   * This is the rule that matters most: an unreachable site must never be
   * reported as a site whose pages are missing their titles.
   */
  const dead = await crawlSite({ origin: "http://127.0.0.1:39118", maxPages: 5, timeoutMs: 2_000 });
  if (dead.outcome !== "unreachable" && dead.outcome !== "robots_unreadable") {
    failures.push(`an unreachable site crawled as "${dead.outcome}"`);
  }
  if (!/could not|unreachable|stopped/i.test(dead.outcomeDetail)) {
    failures.push("an unreachable site did not explain itself");
  }
  for (const page of dead.pages) {
    const facts = readPage(page, "http://127.0.0.1:39118");
    if (facts.wasRead) failures.push("a page that never responded was marked as read");
    const findings = auditPage(facts);
    if (findings.length !== 1 || findings[0].kind !== "not_read") {
      failures.push(`an unread page produced on-page findings: ${findings.map((f) => f.kind).join(", ")}`);
    }
  }

  /* 3. robots.txt that forbids everything stops the crawl entirely. */
  const blockedPort = 39_119;
  const blocked = await startServer(blockedPort, "User-agent: *\nDisallow: /\n");
  try {
    const result = await crawlSite({ origin: `http://127.0.0.1:${blockedPort}`, maxPages: 5, timeoutMs: 5_000 });
    if (result.outcome !== "robots_blocked") {
      failures.push(`a site disallowing everything crawled as "${result.outcome}"`);
    }
    if (result.pages.length) failures.push("pages were read from a site that disallows everything");
  } finally {
    await close(blocked);
  }

  /*
   * 4. An unreadable robots.txt stops the crawl rather than being treated as
   * permission. Served as a 500, which is neither "allowed" nor "absent".
   */
  const brokenPort = 39_120;
  const broken = createServer((req, res) => {
    if (req.url === "/robots.txt") {
      res.writeHead(500);
      res.end("broken");
    } else {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<html><head><title>x</title></head><body>hi</body></html>");
    }
  });
  await new Promise<void>((r) => broken.listen(brokenPort, "127.0.0.1", () => r()));
  try {
    const result = await crawlSite({ origin: `http://127.0.0.1:${brokenPort}`, maxPages: 5, timeoutMs: 5_000 });
    if (result.outcome !== "robots_unreadable") {
      failures.push(`an unreadable robots.txt was treated as "${result.outcome}" rather than stopping the crawl`);
    }
    if (result.pages.length) failures.push("pages were read without knowing what robots.txt allowed");
  } finally {
    await close(broken);
  }

  /* 5. No keyword provider is pretended into existence. */
  if (SUPPORTED_KEYWORD_PROVIDERS.length > 0) {
    /*
     * Not a failure in itself — an adapter may legitimately have been added.
     * What must never happen is a provider being listed that cannot work.
     */
    console.log(`note: ${SUPPORTED_KEYWORD_PROVIDERS.length} keyword provider adapter(s) registered.`);
  }
  const explanation = noProviderExplanation("Search volume");
  if (!/licensed|provider/i.test(explanation) || !/guess|estimate/i.test(explanation)) {
    failures.push("the no-provider explanation does not say why the figure is absent");
  }

  if (failures.length) {
    console.error(`${failures.length} failure(s):`);
    for (const f of failures) console.error(`  ${f}`);
    process.exit(1);
  }
  console.log("SEO controls hold: the crawler honours robots.txt and records what it was told");
  console.log("not to read, stops rather than guessing when robots.txt cannot be read, and");
  console.log("reports an unreachable site as unreachable. A page that was never read produces");
  console.log("exactly one finding saying so and is never counted as missing a title, a");
  console.log("description or anything else. Every on-page finding carries the observation it");
  console.log("rests on, and no keyword figure is invented in the absence of a provider.");
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error);
  process.exit(1);
});
