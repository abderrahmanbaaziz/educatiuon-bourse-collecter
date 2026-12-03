import { z } from "zod";
import { db } from "@/lib/db";
import { config, hasAIProvider } from "@/lib/config";
import { enqueueAggressiveDiscovery, enqueueCrawl } from "@/lib/queue";
import { assertPublicUrl, sameSite } from "@/domain/crawler/url-policy";
import { generateAggressiveQueries } from "./query-generator";
import type { SearchEngine } from "./search-browser";
import { scheduleAggressiveReadyNotification } from "@/domain/notifications/service";

const activeStatuses = ["QUEUED", "SEARCHING", "CRAWLING", "AI_RUNNING"] as const;
const terminalCrawls = ["SUCCEEDED", "FAILED", "CANCELLED"] as const;

export const aggressiveInputSchema = z.object({
  request: z.string().min(3).max(200).transform((value) => value.replace(/\s+/g, " ").trim()),
  queryTarget: z.coerce.number().int().min(10).max(1000).default(100),
  engines: z.array(z.enum(["google", "bing", "duckduckgo"])).min(1).default(["google", "bing", "duckduckgo"]),
});

export async function createAggressiveDiscovery(input: unknown) {
  const data = aggressiveInputSchema.parse(input);
  const active = await db.aggressiveDiscovery.findFirst({ where: { status: { in: [...activeStatuses] } }, select: { id: true } });
  if (active) throw new Error("An aggressive discovery is already running. Stop or finish it before starting another.");
  const generated = generateAggressiveQueries(data.request, data.queryTarget);
  const discovery = await db.aggressiveDiscovery.create({
    data: {
      request: data.request, queryTarget: data.queryTarget, engines: data.engines, generatedQueryCount: generated.length,
      queries: { create: generated.map((item, index) => ({ ...item, engine: data.engines[index % data.engines.length] })) },
    },
  });
  await enqueueAggressiveDiscovery(discovery.id);
  return discovery;
}

async function findOrCreateSource(result: { canonicalUrl: string; title: string | null; domain: string }) {
  const sources = await db.source.findMany({ select: { id: true, scholarshipUrl: true, enabled: true } });
  const existing = sources.find((source) => sameSite(source.scholarshipUrl, result.canonicalUrl));
  if (existing) return existing.enabled ? existing : null;
  const safe = await assertPublicUrl(result.canonicalUrl);
  try {
    return await db.source.create({ data: {
      providerName: (result.title || result.domain).slice(0, 200), homepage: safe.origin,
      scholarshipUrl: result.canonicalUrl, canonicalUrl: result.canonicalUrl, category: "OTHER", trustLevel: "UNVERIFIED",
      priority: 30, notes: "Discovered by browser-based aggressive search; AI was disabled during initial collection.",
    }, select: { id: true, scholarshipUrl: true, enabled: true } });
  } catch {
    return db.source.findFirst({ where: { OR: [{ canonicalUrl: result.canonicalUrl }, { scholarshipUrl: result.canonicalUrl }] }, select: { id: true, scholarshipUrl: true, enabled: true } });
  }
}

export async function processAggressiveDiscovery(discoveryId: string) {
  const discovery = await db.aggressiveDiscovery.findUnique({ where: { id: discoveryId } });
  if (!discovery || discovery.status === "CANCELLED") return;
  if (["READY_FOR_AI", "COMPLETED"].includes(discovery.status)) return;
  if (discovery.status === "AI_RUNNING") return queueApprovedAiCrawls(discoveryId);
  if (discovery.status !== "CRAWLING") {
    await db.aggressiveDiscovery.update({ where: { id: discoveryId }, data: { status: "SEARCHING", startedAt: discovery.startedAt ?? new Date(), error: null } });
    // Playwright only exists in the worker image. Keep it out of the web/API
    // module graph so reading or creating campaigns never loads browser assets.
    const { createSearchBrowser } = await import("./search-browser");
    const browser = await createSearchBrowser();
    try {
    const queries = await db.aggressiveQuery.findMany({ where: { aggressiveDiscoveryId: discoveryId, status: { in: ["PENDING", "RUNNING"] } }, orderBy: { createdAt: "asc" } });
    for (const query of queries) {
      const live = await db.aggressiveDiscovery.findUnique({ where: { id: discoveryId }, select: { status: true } });
      if (!live || live.status === "CANCELLED") return;
      await db.aggressiveQuery.update({ where: { id: query.id }, data: { status: "RUNNING", startedAt: new Date(), error: null } });
      try {
        const results = await browser.search(query.engine as SearchEngine, query.query);
        let newUrls = 0;
        for (const result of results) {
          const exists = await db.aggressiveResult.findUnique({ where: { aggressiveDiscoveryId_canonicalUrl: { aggressiveDiscoveryId: discoveryId, canonicalUrl: result.canonicalUrl } }, select: { id: true } });
          await db.aggressiveResult.upsert({
            where: { aggressiveDiscoveryId_canonicalUrl: { aggressiveDiscoveryId: discoveryId, canonicalUrl: result.canonicalUrl } },
            update: { occurrences: { increment: 1 }, title: result.title, snippet: result.snippet, queryIds: { push: query.id } },
            create: { aggressiveDiscoveryId: discoveryId, ...result, queryIds: [query.id] },
          });
          if (!exists) newUrls++;
        }
        await db.$transaction([
          db.aggressiveQuery.update({ where: { id: query.id }, data: { status: "SUCCEEDED", resultCount: results.length, newUrlCount: newUrls, finishedAt: new Date() } }),
          db.aggressiveDiscovery.update({ where: { id: discoveryId }, data: { executedQueryCount: { increment: 1 }, resultCount: { increment: results.length }, uniqueUrlCount: { increment: newUrls } } }),
        ]);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await db.$transaction([
          db.aggressiveQuery.update({ where: { id: query.id }, data: { status: "FAILED", error: message, finishedAt: new Date() } }),
          db.aggressiveDiscovery.update({ where: { id: discoveryId }, data: { executedQueryCount: { increment: 1 }, failedQueryCount: { increment: 1 } } }),
        ]);
      }
    }
    } finally { await browser.close(); }
  }

  const results = await db.aggressiveResult.findMany({ where: { aggressiveDiscoveryId: discoveryId, discoveryCrawlJobId: null }, orderBy: [{ occurrences: "desc" }, { createdAt: "asc" }], take: config.AGGRESSIVE_MAX_UNIQUE_URLS });
  const domains = await db.aggressiveResult.findMany({ where: { aggressiveDiscoveryId: discoveryId }, distinct: ["domain"], select: { domain: true } });
  await db.aggressiveDiscovery.update({ where: { id: discoveryId }, data: { status: "CRAWLING", searchFinishedAt: discovery.searchFinishedAt ?? new Date(), uniqueDomainCount: domains.length } });
  for (const result of results) {
    const live = await db.aggressiveDiscovery.findUnique({ where: { id: discoveryId }, select: { status: true } });
    if (!live || live.status === "CANCELLED") return;
    try {
      const source = await findOrCreateSource(result);
      if (!source?.enabled) throw new Error("Website source is disabled");
      const crawl = await db.crawlJob.create({ data: {
        sourceId: source.id, rootUrl: result.canonicalUrl, maxDepth: 1, pageLimit: config.AGGRESSIVE_CRAWL_PAGE_LIMIT,
        aiEnabled: false, forceAiExtraction: false,
        frontier: { create: { url: result.canonicalUrl, canonicalUrl: result.canonicalUrl, depth: 0 } },
      } });
      await db.aggressiveResult.update({ where: { id: result.id }, data: { discoveryCrawlJobId: crawl.id, crawlError: null } });
      await enqueueCrawl(crawl.id);
    } catch (error) {
      await db.aggressiveResult.update({ where: { id: result.id }, data: { crawlError: error instanceof Error ? error.message.slice(0, 500) : "Could not queue crawl" } });
    }
  }
  const totalQueued = await db.aggressiveResult.count({ where: { aggressiveDiscoveryId: discoveryId, discoveryCrawlJobId: { not: null } } });
  await db.aggressiveDiscovery.update({ where: { id: discoveryId }, data: { crawlQueuedCount: totalQueued } });
  if (!totalQueued) await markReadyForAi(discoveryId);
  else {
    const linked = await db.aggressiveResult.findFirst({ where: { aggressiveDiscoveryId: discoveryId, discoveryCrawlJobId: { not: null } }, select: { discoveryCrawlJobId: true } });
    if (linked?.discoveryCrawlJobId) await reconcileAggressiveCrawl(linked.discoveryCrawlJobId);
  }
}

async function markReadyForAi(discoveryId: string) {
  const updated = await db.aggressiveDiscovery.updateMany({ where: { id: discoveryId, status: "CRAWLING" }, data: { status: "READY_FOR_AI", crawlFinishedAt: new Date() } });
  if (updated.count) await scheduleAggressiveReadyNotification(discoveryId).catch(() => null);
}

export async function reconcileAggressiveCrawl(crawlJobId: string) {
  const result = await db.aggressiveResult.findFirst({ where: { OR: [{ discoveryCrawlJobId: crawlJobId }, { aiCrawlJobId: crawlJobId }] }, select: { aggressiveDiscoveryId: true, discoveryCrawlJobId: true, aiCrawlJobId: true } });
  if (!result) return;
  const discovery = await db.aggressiveDiscovery.findUnique({ where: { id: result.aggressiveDiscoveryId } });
  if (!discovery || discovery.status === "CANCELLED") return;
  if (discovery.status === "CRAWLING") {
    const rows = await db.aggressiveResult.findMany({ where: { aggressiveDiscoveryId: discovery.id, discoveryCrawlJobId: { not: null } }, select: { discoveryCrawlJob: { select: { status: true } } } });
    const complete = rows.filter((row) => row.discoveryCrawlJob && terminalCrawls.includes(row.discoveryCrawlJob.status as typeof terminalCrawls[number])).length;
    await db.aggressiveDiscovery.update({ where: { id: discovery.id }, data: { crawlCompletedCount: complete } });
    if (rows.length > 0 && complete === rows.length) await markReadyForAi(discovery.id);
  } else if (discovery.status === "AI_RUNNING") {
    const rows = await db.aggressiveResult.findMany({ where: { aggressiveDiscoveryId: discovery.id, aiCrawlJobId: { not: null } }, select: { aiCrawlJob: { select: { status: true } } } });
    const complete = rows.filter((row) => row.aiCrawlJob && terminalCrawls.includes(row.aiCrawlJob.status as typeof terminalCrawls[number])).length;
    await db.aggressiveDiscovery.update({ where: { id: discovery.id }, data: { aiCompletedCount: complete, ...(rows.length > 0 && complete === rows.length ? { status: "COMPLETED", finishedAt: new Date() } : {}) } });
  }
}

export async function approveAggressiveAi(discoveryId: string) {
  if (!hasAIProvider) throw new Error("AI provider is not configured");
  const discovery = await db.aggressiveDiscovery.findUnique({ where: { id: discoveryId } });
  if (!discovery || discovery.status !== "READY_FOR_AI") throw new Error("This discovery is not ready for AI approval");
  await db.aggressiveDiscovery.update({ where: { id: discoveryId }, data: { status: "AI_RUNNING", aiApprovedAt: new Date() } });
  await enqueueAggressiveDiscovery(discoveryId, "ai");
  return { queued: true };
}

async function queueApprovedAiCrawls(discoveryId: string) {
  const results = await db.aggressiveResult.findMany({ where: { aggressiveDiscoveryId: discoveryId, aiCrawlJobId: null, discoveryCrawlJob: { status: "SUCCEEDED" } }, include: { discoveryCrawlJob: { select: { sourceId: true } } } });
  for (const result of results) {
    const live = await db.aggressiveDiscovery.findUnique({ where: { id: discoveryId }, select: { status: true } });
    if (!live || live.status !== "AI_RUNNING") return;
    const crawl = await db.crawlJob.create({ data: {
      sourceId: result.discoveryCrawlJob?.sourceId, rootUrl: result.canonicalUrl, maxDepth: config.CRAWLER_MAX_DEPTH,
      pageLimit: config.AGGRESSIVE_AI_PAGE_LIMIT, aiEnabled: true, forceAiExtraction: true,
      frontier: { create: { url: result.canonicalUrl, canonicalUrl: result.canonicalUrl, depth: 0 } },
    } });
    await db.aggressiveResult.update({ where: { id: result.id }, data: { aiCrawlJobId: crawl.id } });
    await enqueueCrawl(crawl.id);
  }
  const queued = await db.aggressiveResult.count({ where: { aggressiveDiscoveryId: discoveryId, aiCrawlJobId: { not: null } } });
  await db.aggressiveDiscovery.update({ where: { id: discoveryId }, data: { aiQueuedCount: queued, ...(queued ? {} : { status: "COMPLETED", finishedAt: new Date() }) } });
  if (queued) {
    const linked = await db.aggressiveResult.findFirst({ where: { aggressiveDiscoveryId: discoveryId, aiCrawlJobId: { not: null } }, select: { aiCrawlJobId: true } });
    if (linked?.aiCrawlJobId) await reconcileAggressiveCrawl(linked.aiCrawlJobId);
  }
}

export async function cancelAggressiveDiscovery(discoveryId: string) {
  const result = await db.aggressiveResult.findMany({ where: { aggressiveDiscoveryId: discoveryId }, select: { discoveryCrawlJobId: true, aiCrawlJobId: true } });
  const ids = result.flatMap((row) => [row.discoveryCrawlJobId, row.aiCrawlJobId]).filter((id): id is string => Boolean(id));
  await db.$transaction([
    db.aggressiveDiscovery.update({ where: { id: discoveryId }, data: { status: "CANCELLED", finishedAt: new Date() } }),
    db.crawlJob.updateMany({ where: { id: { in: ids }, status: { in: ["QUEUED", "ACTIVE"] } }, data: { status: "CANCELLED", finishedAt: new Date(), error: "Aggressive discovery stopped by administrator" } }),
    db.crawlFrontier.updateMany({ where: { crawlJobId: { in: ids }, status: { in: ["PENDING", "PROCESSING"] } }, data: { status: "SKIPPED", lastError: "Stopped by administrator" } }),
  ]);
  return { cancelled: true };
}
