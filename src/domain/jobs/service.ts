import { createHash } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { config } from "@/lib/config";
import { billingMonth, selectSerpAccount } from "@/domain/search/serpapi";
import { chooseApplyUrl, classifyJobAccess, evaluateJobLocation, hasEveryFacet, isEmptyGoogleJobsError, postedAgeDays, scoreTechnicalJob, textMatchesFacet } from "./matching";

const optionSchema = z.object({ title: z.string().optional(), link: z.string().url() });
const jobSchema = z.object({
  title: z.string().min(1), company_name: z.string().default("Unknown company"), location: z.string().optional(),
  via: z.string().optional(), description: z.string().optional(), job_id: z.string().optional(), share_link: z.string().url().optional(),
  apply_options: z.array(optionSchema).default([]), extensions: z.array(z.string()).default([]),
  detected_extensions: z.record(z.string(), z.unknown()).optional(),
}).passthrough();
const responseSchema = z.object({
  error: z.string().optional(), jobs_results: z.array(jobSchema).default([]),
  serpapi_pagination: z.object({ next_page_token: z.string().optional() }).passthrough().optional(),
});
type SerpJob = z.infer<typeof jobSchema>;

function providerId(job: SerpJob) {
  if (job.job_id) return `serpapi:${job.job_id}`;
  return `serpapi:${createHash("sha256").update(`${job.title}|${job.company_name}|${job.location ?? ""}`.toLocaleLowerCase("en-US")).digest("hex")}`;
}

function buildQuery(run: { query: string; skills: string[]; workplaceTypes: string[]; employmentTypes: string[]; seniorityLevels: string[] }) {
  const parts = [run.query];
  if (run.skills.length) parts.push(`(${run.skills.slice(0, 6).join(" OR ")})`);
  if (!hasEveryFacet(run.workplaceTypes, ["Remote", "Hybrid", "On-site"]) && run.workplaceTypes.some((value) => value.toLocaleLowerCase("en-US") === "remote")) parts.push("remote");
  if (run.employmentTypes.length === 1) parts.push(run.employmentTypes[0]);
  if (run.seniorityLevels.length === 1) parts.push(run.seniorityLevels[0]);
  return parts.join(" ");
}

function getDetected(job: SerpJob, key: string): string | null {
  const value = job.detected_extensions?.[key];
  return typeof value === "string" ? value : typeof value === "boolean" && value ? key.replaceAll("_", " ") : null;
}

function decide(run: { locations: string[]; skills: string[]; workplaceTypes: string[]; employmentTypes: string[]; seniorityLevels: string[]; postedWithinDays: number | null; accessMode: string }, job: SerpJob) {
  const tech = scoreTechnicalJob({ title: job.title, description: job.description, requestedSkills: run.skills });
  const access = classifyJobAccess(job.description, job.location);
  const workplace = getDetected(job, "work_from_home") ?? job.extensions.find((value) => /remote|hybrid|on.?site/i.test(value)) ?? [job.title, job.description].find((value) => /remote|hybrid|on.?site/i.test(value ?? ""))?.match(/remote|hybrid|on.?site/i)?.[0] ?? null;
  const employment = getDetected(job, "schedule_type") ?? job.extensions.find((value) => /full.?time|part.?time|contract|internship|temporary/i.test(value)) ?? null;
  const seniority = job.extensions.find((value) => /intern|entry|junior|associate|mid|senior|lead|director|executive/i.test(value)) ?? null;
  const posted = getDetected(job, "posted_at") ?? job.extensions.find((value) => /ago|today|just posted/i.test(value)) ?? null;
  const age = postedAgeDays(posted);
  const location = evaluateJobLocation({ requestedLocations: run.locations, listingLocation: job.location, title: job.title, accessStatus: access.status });
  let rejectionReason: string | null = null;
  if (!tech.isTechnical) rejectionReason = "The title and description do not contain enough technical-role evidence.";
  else if (!location.accepted) rejectionReason = location.reason;
  else if (!textMatchesFacet(workplace, run.workplaceTypes, ["Remote", "Hybrid", "On-site"])) rejectionReason = `Workplace type does not match: ${run.workplaceTypes.join(", ")}.`;
  else if (!textMatchesFacet(employment, run.employmentTypes, ["Full-time", "Contract", "Internship"])) rejectionReason = `Employment type does not match: ${run.employmentTypes.join(", ")}.`;
  else if (!textMatchesFacet(seniority, run.seniorityLevels, ["Entry", "Junior", "Mid", "Senior"])) rejectionReason = `Seniority does not match: ${run.seniorityLevels.join(", ")}.`;
  else if (run.postedWithinDays && age !== null && age > run.postedWithinDays) rejectionReason = `Posted more than ${run.postedWithinDays} days ago.`;
  else if (run.accessMode === "REQUIRE" && access.status !== "INTERNATIONAL_FRIENDLY") rejectionReason = access.status === "RESTRICTED" ? access.reason : "International or visa eligibility is not confirmed.";
  return { tech, access, workplace, employment, seniority, posted, accepted: !rejectionReason, rejectionReason };
}

async function fetchPage(query: string, location: string | undefined, nextPageToken?: string) {
  const total = await db.aPIUsage.aggregate({ where: { provider: "serpapi", billingMonth: billingMonth() }, _sum: { requests: true } });
  if ((total._sum.requests ?? 0) >= config.SERPAPI_MONTHLY_BUDGET) throw new Error("Monthly SerpAPI budget is exhausted");
  const account = await selectSerpAccount();
  const params = new URLSearchParams({ engine: "google_jobs", q: query, hl: "en", api_key: account.key, output: "json" });
  if (location) params.set("location", location);
  if (nextPageToken) params.set("next_page_token", nextPageToken);
  const response = await fetch(`https://serpapi.com/search?${params}`, { signal: AbortSignal.timeout(45_000) });
  await db.aPIUsage.create({ data: { provider: "serpapi", account: account.name, operation: response.ok ? "google_jobs" : "google_jobs_failed", billingMonth: billingMonth() } });
  if (!response.ok) throw new Error(`SerpAPI Google Jobs returned HTTP ${response.status}`);
  const payload = responseSchema.parse(await response.json());
  if (payload.error) {
    if (isEmptyGoogleJobsError(payload.error)) return { ...payload, jobs_results: [], serpapi_pagination: undefined };
    throw new Error(payload.error);
  }
  return payload;
}

export async function processJobSearch(runId: string) {
  const run = await db.jobSearchRun.findUnique({ where: { id: runId } });
  if (!run || run.status === "CANCELLED" || run.status === "COMPLETED") return;
  await db.jobSearchRun.update({ where: { id: runId }, data: { status: "RUNNING", startedAt: run.startedAt ?? new Date(), error: null } });
  try {
    const query = buildQuery(run);
    const locations = run.locations.length ? run.locations : [undefined];
    const states = locations.map((location) => ({ location, token: undefined as string | undefined, done: false }));
    const seen = new Set<string>();
    let position = 0;
    let paidSearchCount = run.paidSearchCount;
    let matchedCount = 0;
    let rejectedCount = 0;
    let newJobCount = 0;

    while (seen.size < run.maxResults && states.some((state) => !state.done)) {
      for (const state of states) {
        if (state.done || seen.size >= run.maxResults) continue;
        const live = await db.jobSearchRun.findUnique({ where: { id: runId }, select: { status: true } });
        if (!live || live.status === "CANCELLED") return;
        const page = await fetchPage(query, state.location, state.token);
        paidSearchCount++;
        state.token = page.serpapi_pagination?.next_page_token;
        state.done = !state.token || page.jobs_results.length === 0;
        for (const raw of page.jobs_results) {
          if (seen.size >= run.maxResults) break;
          const externalId = providerId(raw);
          if (seen.has(externalId)) continue;
          seen.add(externalId); position++;
          const prior = await db.jobOpportunity.findUnique({ where: { providerJobId: externalId }, select: { id: true } });
          const decision = decide(run, raw);
          const applyUrl = chooseApplyUrl(raw.apply_options, raw.share_link);
          const job = await db.jobOpportunity.upsert({
            where: { providerJobId: externalId },
            update: { title: raw.title, company: raw.company_name, location: raw.location, source: raw.via, description: raw.description, shareUrl: raw.share_link, applyUrl, applyOptions: raw.apply_options, extensions: raw.extensions, detectedExtensions: (raw.detected_extensions ?? {}) as Prisma.InputJsonValue, workplaceType: decision.workplace, employmentType: decision.employment, seniorityLevel: decision.seniority, postedAtLabel: decision.posted, techScore: decision.tech.score, matchedSkills: decision.tech.matchedSkills, accessStatus: decision.access.status, accessReason: decision.access.reason, visaSponsorship: decision.access.visaSponsorship, lastSeenAt: new Date() },
            create: { providerJobId: externalId, title: raw.title, company: raw.company_name, location: raw.location, source: raw.via, description: raw.description, shareUrl: raw.share_link, applyUrl, applyOptions: raw.apply_options, extensions: raw.extensions, detectedExtensions: (raw.detected_extensions ?? {}) as Prisma.InputJsonValue, workplaceType: decision.workplace, employmentType: decision.employment, seniorityLevel: decision.seniority, postedAtLabel: decision.posted, techScore: decision.tech.score, matchedSkills: decision.tech.matchedSkills, accessStatus: decision.access.status, accessReason: decision.access.reason, visaSponsorship: decision.access.visaSponsorship },
          });
          await db.jobSearchResult.upsert({
            where: { jobSearchRunId_jobId: { jobSearchRunId: runId, jobId: job.id } },
            update: { position, locationQuery: state.location, accepted: decision.accepted, rejectionReason: decision.rejectionReason },
            create: { jobSearchRunId: runId, jobId: job.id, position, locationQuery: state.location, isNew: !prior, accepted: decision.accepted, rejectionReason: decision.rejectionReason },
          });
          if (!prior) newJobCount++;
          if (decision.accepted) matchedCount++; else rejectedCount++;
        }
        const [resultCount, acceptedTotal, rejectedTotal, newTotal] = await Promise.all([
          db.jobSearchResult.count({ where: { jobSearchRunId: runId } }),
          db.jobSearchResult.count({ where: { jobSearchRunId: runId, accepted: true } }),
          db.jobSearchResult.count({ where: { jobSearchRunId: runId, accepted: false } }),
          db.jobSearchResult.count({ where: { jobSearchRunId: runId, isNew: true } }),
        ]);
        matchedCount = acceptedTotal; rejectedCount = rejectedTotal; newJobCount = newTotal;
        await db.jobSearchRun.update({ where: { id: runId }, data: { paidSearchCount, resultCount, matchedCount, rejectedCount, newJobCount } });
      }
    }
    const resultCount = await db.jobSearchResult.count({ where: { jobSearchRunId: runId } });
    await db.jobSearchRun.update({ where: { id: runId }, data: { status: "COMPLETED", paidSearchCount, resultCount, matchedCount, rejectedCount, newJobCount, finishedAt: new Date() } });
  } catch (error) {
    await db.jobSearchRun.update({ where: { id: runId }, data: { status: "FAILED", error: error instanceof Error ? error.message.slice(0, 1000) : String(error), finishedAt: new Date() } });
    throw error;
  }
}
