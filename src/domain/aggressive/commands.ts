import { z } from "zod";
import { db } from "@/lib/db";
import { hasAIProvider } from "@/lib/config";
import { enqueueAggressiveDiscovery } from "@/lib/queue";
import { generateAggressiveQueries } from "./query-generator";

const activeStatuses = ["QUEUED", "SEARCHING", "CRAWLING", "AI_RUNNING"] as const;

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

export async function approveAggressiveAi(discoveryId: string) {
  if (!hasAIProvider) throw new Error("AI provider is not configured");
  const discovery = await db.aggressiveDiscovery.findUnique({ where: { id: discoveryId } });
  if (!discovery || discovery.status !== "READY_FOR_AI") throw new Error("This discovery is not ready for AI approval");
  await db.aggressiveDiscovery.update({ where: { id: discoveryId }, data: { status: "AI_RUNNING", aiApprovedAt: new Date() } });
  await enqueueAggressiveDiscovery(discoveryId, "ai");
  return { queued: true };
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
