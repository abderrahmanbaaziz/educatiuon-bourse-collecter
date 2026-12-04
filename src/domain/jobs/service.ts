import { createHash } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { config } from "@/lib/config";
import { billingMonth, selectSerpAccount } from "@/domain/search/serpapi";
import { scheduleJobMatchNotification } from "@/domain/notifications/service";
import { reviewAmbiguousJobLocation } from "./ai-review";
import { buildJobSearchLanes, canonicalJobUrl, chooseApplyUrl, classifyJobAccess, evaluateJobLocation, hasRemoteWorkEvidence, isEmptyGoogleJobsError, isRetryableJobSearchError, jobRejectionReason, postedAgeDays, scoreTechnicalJob } from "./matching";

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

function getDetected(job: SerpJob, key: string): string | null {
  const value = job.detected_extensions?.[key];
  return typeof value === "string" ? value : typeof value === "boolean" && value ? key.replaceAll("_", " ") : null;
}

async function decide(run: { locations: string[]; skills: string[]; workplaceTypes: string[]; employmentTypes: string[]; seniorityLevels: string[]; postedWithinDays: number | null; accessMode: string }, job: SerpJob, allowAiReview: boolean) {
  const tech = scoreTechnicalJob({ title: job.title, description: job.description, requestedSkills: run.skills });
  let workplace = getDetected(job, "work_from_home") ?? job.extensions.find((value) => /remote|hybrid|on.?site/i.test(value)) ?? [job.title, job.description].find((value) => /remote|hybrid|on.?site/i.test(value ?? ""))?.match(/remote|hybrid|on.?site/i)?.[0] ?? null;
  let access = classifyJobAccess(job.description, job.location, { title: job.title, workplaceType: workplace, extensions: job.extensions });
  const employment = getDetected(job, "schedule_type") ?? job.extensions.find((value) => /full.?time|part.?time|contract|internship|temporary/i.test(value)) ?? null;
  let seniority = job.extensions.find((value) => /intern|entry|junior|associate|mid|senior|lead|director|executive/i.test(value)) ?? null;
  let experience = job.description?.match(/\b(?:at least\s+)?\d+(?:\s*[-–]\s*\d+)?\+?\s+years?(?:\s+of)?\s+experience\b/i)?.[0] ?? null;
  const posted = getDetected(job, "posted_at") ?? job.extensions.find((value) => /ago|today|just posted/i.test(value)) ?? null;
  const age = postedAgeDays(posted);
  let location = evaluateJobLocation({ requestedLocations: run.locations, listingLocation: job.location, title: job.title, accessStatus: access.status });
  let aiReview = null;
  let aiReviewAttempted = false;
  const remoteEvidence = hasRemoteWorkEvidence(job.title, job.description, workplace, ...job.extensions);
  if (allowAiReview && tech.isTechnical && !location.accepted && (location.needsAiReview || remoteEvidence)) {
    aiReviewAttempted = true;
    try {
      aiReview = await reviewAmbiguousJobLocation({
        title: job.title, company: job.company_name, listingLocation: job.location,
        requestedLocations: run.locations, description: job.description, extensions: job.extensions,
      });
      if (aiReview && aiReview.confidence !== "LOW" && (aiReview.location_matches || aiReview.internationally_eligible)) {
        location = { ...location, accepted: true, reason: `AI double-check: ${aiReview.reason}` };
      }
      workplace ??= aiReview?.workplace_type ?? null;
      seniority ??= aiReview?.seniority ?? null;
      experience ??= aiReview?.experience_required ?? null;
      if (aiReview?.internationally_eligible && aiReview.confidence !== "LOW") {
        access = { status: "INTERNATIONAL_FRIENDLY", reason: `AI double-check: ${aiReview.reason}`, visaSponsorship: null };
      }
      if (aiReview?.skills.length) tech.matchedSkills = [...new Set([...tech.matchedSkills, ...aiReview.skills])].slice(0, 20);
    } catch {
      // The deterministic decision remains authoritative when the optional provider is unavailable.
    }
  }
  const rejectionReason = jobRejectionReason({ isTechnical: tech.isTechnical, location, workplace, employment, seniority, postedAgeDays: age, access, filters: run });
  return { tech, access, location, workplace, employment, seniority, experience, posted, accepted: !rejectionReason, rejectionReason, aiReview, aiReviewAttempted };
}

async function fetchPage(query: string, location: string | undefined, nextPageToken?: string) {
  const total = await db.aPIUsage.aggregate({ where: { provider: "serpapi", billingMonth: billingMonth() }, _sum: { requests: true } });
  if ((total._sum.requests ?? 0) >= config.SERPAPI_MONTHLY_BUDGET) throw new Error("Monthly SerpAPI budget is exhausted");
  const account = await selectSerpAccount();
  const params = new URLSearchParams({ engine: "google_jobs", q: query, hl: "en", api_key: account.key, output: "json" });
  if (location) params.set("location", location);
  if (nextPageToken) params.set("next_page_token", nextPageToken);
  let operation = "google_jobs_failed";
  try {
    const response = await fetch(`https://serpapi.com/search?${params}`, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`SerpAPI Google Jobs returned HTTP ${response.status}`);
    const payload = responseSchema.parse(await response.json());
    if (payload.error) {
      if (isEmptyGoogleJobsError(payload.error)) {
        operation = "google_jobs";
        return { ...payload, jobs_results: [], serpapi_pagination: undefined };
      }
      throw new Error(payload.error);
    }
    operation = "google_jobs";
    return payload;
  } finally {
    await db.aPIUsage.create({ data: { provider: "serpapi", account: account.name, operation, billingMonth: billingMonth() } });
  }
}

export async function processJobSearch(runId: string) {
  const run = await db.jobSearchRun.findUnique({ where: { id: runId } });
  if (!run || run.status === "CANCELLED" || run.status === "COMPLETED") return;
  await db.jobSearchRun.update({ where: { id: runId }, data: { status: "RUNNING", startedAt: run.startedAt ?? new Date(), error: null, completionNote: null } });
  try {
    const states = buildJobSearchLanes(run).map((lane) => ({ ...lane, token: undefined as string | undefined, done: false, pages: 0 }));
    const existingResults = await db.jobSearchResult.findMany({
      where: { jobSearchRunId: runId },
      select: { position: true, accepted: true, isNew: true, job: { select: { providerJobId: true, canonicalUrl: true } } },
    });
    const seen = new Set(existingResults.flatMap((result) => [result.job.providerJobId, result.job.canonicalUrl].filter((value): value is string => Boolean(value))));
    let position = existingResults.reduce((maximum, result) => Math.max(maximum, result.position), 0);
    let resultCount = existingResults.length;
    let paidSearchCount = run.paidSearchCount;
    let matchedCount = existingResults.filter((result) => result.accepted).length;
    let rejectedCount = existingResults.filter((result) => !result.accepted).length;
    let newJobCount = existingResults.filter((result) => result.isNew).length;
    let searchesThisAttempt = 0;
    const failedLanes = new Set<string>();
    const maxPaidPages = Math.min(40, Math.max(8, Math.ceil(run.maxResults / 10) * 4));

    while (resultCount < run.maxResults && searchesThisAttempt < maxPaidPages && states.some((state) => !state.done)) {
      for (const state of states) {
        if (state.done || resultCount >= run.maxResults || searchesThisAttempt >= maxPaidPages) continue;
        const live = await db.jobSearchRun.findUnique({ where: { id: runId }, select: { status: true } });
        if (!live || live.status === "CANCELLED") return;
        let page: Awaited<ReturnType<typeof fetchPage>> | null = null;
        let pageError: unknown;
        for (let attempt = 0; attempt < 2 && searchesThisAttempt < maxPaidPages; attempt++) {
          paidSearchCount++; searchesThisAttempt++;
          try {
            page = await fetchPage(state.query, state.location, state.token);
            break;
          } catch (error) {
            pageError = error;
            if (!isRetryableJobSearchError(error) || attempt === 1) break;
            await new Promise((resolve) => setTimeout(resolve, 1_500 * (attempt + 1)));
          }
        }
        if (!page) {
          if (!isRetryableJobSearchError(pageError)) throw pageError;
          state.done = true;
          failedLanes.add(`${state.query}|${state.location ?? "worldwide"}`);
          await db.jobSearchRun.update({ where: { id: runId }, data: { paidSearchCount } });
          continue;
        }
        state.pages++;
        state.token = page.serpapi_pagination?.next_page_token;
        state.done = !state.token || page.jobs_results.length === 0 || state.pages >= 3;
        for (const raw of page.jobs_results) {
          if (resultCount >= run.maxResults) break;
          const externalId = providerId(raw);
          const applyUrl = chooseApplyUrl(raw.apply_options, raw.share_link);
          const canonicalUrl = canonicalJobUrl(applyUrl ?? raw.share_link);
          const identity = canonicalUrl ?? externalId;
          if (seen.has(identity) || seen.has(externalId)) continue;
          seen.add(identity); seen.add(externalId);
          const identityMatches: Prisma.JobOpportunityWhereInput[] = [{ providerJobId: externalId }];
          if (canonicalUrl) identityMatches.push({ canonicalUrl });
          if (applyUrl) identityMatches.push({ applyUrl });
          if (raw.share_link) identityMatches.push({ shareUrl: raw.share_link });
          const prior = await db.jobOpportunity.findFirst({ where: { OR: identityMatches }, select: { id: true } });
          if (prior) continue;
          const decision = await decide(run, raw, true);
          position++;
          const job = await db.jobOpportunity.upsert({
            where: { providerJobId: externalId },
            update: { title: raw.title, company: raw.company_name, location: raw.location, source: raw.via, description: raw.description, shareUrl: raw.share_link, applyUrl, canonicalUrl, applyOptions: raw.apply_options, extensions: raw.extensions, detectedExtensions: (raw.detected_extensions ?? {}) as Prisma.InputJsonValue, workplaceType: decision.workplace, employmentType: decision.employment, seniorityLevel: decision.seniority, experienceRequired: decision.experience, postedAtLabel: decision.posted, techScore: decision.tech.score, matchedSkills: decision.tech.matchedSkills, accessStatus: decision.access.status, accessReason: decision.access.reason, visaSponsorship: decision.access.visaSponsorship, aiReviewed: Boolean(decision.aiReview), aiMatch: decision.aiReview ? decision.aiReview.location_matches || decision.aiReview.internationally_eligible : null, aiReviewReason: decision.aiReview?.reason, lastSeenAt: new Date() },
            create: { providerJobId: externalId, title: raw.title, company: raw.company_name, location: raw.location, source: raw.via, description: raw.description, shareUrl: raw.share_link, applyUrl, canonicalUrl, applyOptions: raw.apply_options, extensions: raw.extensions, detectedExtensions: (raw.detected_extensions ?? {}) as Prisma.InputJsonValue, workplaceType: decision.workplace, employmentType: decision.employment, seniorityLevel: decision.seniority, experienceRequired: decision.experience, postedAtLabel: decision.posted, techScore: decision.tech.score, matchedSkills: decision.tech.matchedSkills, accessStatus: decision.access.status, accessReason: decision.access.reason, visaSponsorship: decision.access.visaSponsorship, aiReviewed: Boolean(decision.aiReview), aiMatch: decision.aiReview ? decision.aiReview.location_matches || decision.aiReview.internationally_eligible : null, aiReviewReason: decision.aiReview?.reason },
          });
          await db.jobSearchResult.upsert({
            where: { jobSearchRunId_jobId: { jobSearchRunId: runId, jobId: job.id } },
            update: { position, locationQuery: state.location, accepted: decision.accepted, rejectionReason: decision.rejectionReason },
            create: { jobSearchRunId: runId, jobId: job.id, position, locationQuery: state.location, isNew: true, accepted: decision.accepted, rejectionReason: decision.rejectionReason },
          });
          resultCount++; newJobCount++;
          if (decision.accepted) {
            matchedCount++;
            await scheduleJobMatchNotification(job.id).catch(() => null);
          } else rejectedCount++;
        }
        const [countedResults, acceptedTotal, rejectedTotal, newTotal] = await Promise.all([
          db.jobSearchResult.count({ where: { jobSearchRunId: runId } }),
          db.jobSearchResult.count({ where: { jobSearchRunId: runId, accepted: true } }),
          db.jobSearchResult.count({ where: { jobSearchRunId: runId, accepted: false } }),
          db.jobSearchResult.count({ where: { jobSearchRunId: runId, isNew: true } }),
        ]);
        resultCount = countedResults; matchedCount = acceptedTotal; rejectedCount = rejectedTotal; newJobCount = newTotal;
        await db.jobSearchRun.update({ where: { id: runId }, data: { paidSearchCount, resultCount, matchedCount, rejectedCount, newJobCount } });
      }
    }
    resultCount = await db.jobSearchResult.count({ where: { jobSearchRunId: runId } });
    const skippedNote = failedLanes.size ? ` ${failedLanes.size} search ${failedLanes.size === 1 ? "lane was" : "lanes were"} skipped after temporary provider failures.` : "";
    const completionNote = resultCount >= run.maxResults
      ? `Reached the target with ${resultCount} unique, previously unseen job links.${skippedNote}`
      : `Collected ${resultCount} unique, previously unseen job links after ${searchesThisAttempt} paid requests; the available query lanes were exhausted.${skippedNote}`;
    await db.jobSearchRun.update({ where: { id: runId }, data: { status: "COMPLETED", paidSearchCount, resultCount, matchedCount, rejectedCount, newJobCount, completionNote, finishedAt: new Date() } });
  } catch (error) {
    await db.jobSearchRun.update({ where: { id: runId }, data: { status: "FAILED", error: error instanceof Error ? error.message.slice(0, 1000) : String(error), finishedAt: new Date() } });
    throw error;
  }
}

export async function repairWorldwideRemoteJobMatches() {
  const staleResults = await db.jobSearchResult.findMany({
    where: {
      accepted: false,
      rejectionReason: { contains: "international eligibility is not explicit" },
    },
    take: 1_000,
    include: { job: true, jobSearchRun: true },
  });
  const affectedRuns = new Set<string>();
  let repaired = 0;

  for (const result of staleResults) {
    const { job, jobSearchRun: run } = result;
    const access = classifyJobAccess(job.description, job.location, {
      title: job.title,
      workplaceType: job.workplaceType,
      extensions: job.extensions,
    });
    if (access.status !== "INTERNATIONAL_FRIENDLY") continue;
    const location = evaluateJobLocation({ requestedLocations: run.locations, listingLocation: job.location, title: job.title, accessStatus: access.status });
    const rejectionReason = jobRejectionReason({
      isTechnical: job.techScore >= 4,
      location,
      workplace: job.workplaceType,
      employment: job.employmentType,
      seniority: job.seniorityLevel,
      postedAgeDays: postedAgeDays(job.postedAtLabel),
      access,
      filters: run,
    });
    const accepted = !rejectionReason;
    await db.$transaction([
      db.jobOpportunity.update({ where: { id: job.id }, data: { accessStatus: access.status, accessReason: access.reason, visaSponsorship: access.visaSponsorship } }),
      db.jobSearchResult.update({ where: { id: result.id }, data: { accepted, rejectionReason } }),
    ]);
    affectedRuns.add(run.id);
    if (accepted) {
      repaired++;
      await scheduleJobMatchNotification(job.id).catch(() => null);
    }
  }

  for (const runId of affectedRuns) {
    const [resultCount, matchedCount, rejectedCount, newJobCount] = await Promise.all([
      db.jobSearchResult.count({ where: { jobSearchRunId: runId } }),
      db.jobSearchResult.count({ where: { jobSearchRunId: runId, accepted: true } }),
      db.jobSearchResult.count({ where: { jobSearchRunId: runId, accepted: false } }),
      db.jobSearchResult.count({ where: { jobSearchRunId: runId, isNew: true } }),
    ]);
    await db.jobSearchRun.update({ where: { id: runId }, data: { resultCount, matchedCount, rejectedCount, newJobCount } });
  }

  return { reviewed: staleResults.length, repaired, affectedRuns: affectedRuns.size };
}
