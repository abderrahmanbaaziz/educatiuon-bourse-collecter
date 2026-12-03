import { z } from "zod";
import { db } from "@/lib/db";
import { enqueueJobSearch } from "@/lib/queue";

const list = z.array(z.string().trim().min(1).max(80)).max(20).default([]).transform((values) => [...new Set(values)]);

export const jobSearchInputSchema = z.object({
  query: z.string().trim().min(2).max(160).transform((value) => value.replace(/\s+/g, " ")),
  locations: list,
  skills: list,
  workplaceTypes: list,
  employmentTypes: list,
  seniorityLevels: list,
  accessMode: z.enum(["ANY", "PREFER", "REQUIRE"]).default("PREFER"),
  postedWithinDays: z.coerce.number().int().min(1).max(90).optional().nullable(),
  maxResults: z.coerce.number().int().min(10).max(200).default(50),
});

export async function createJobSearch(input: unknown) {
  const data = jobSearchInputSchema.parse(input);
  const active = await db.jobSearchRun.findFirst({ where: { status: { in: ["QUEUED", "RUNNING"] } }, select: { id: true } });
  if (active) throw new Error("A job search is already running. Wait for it to finish or stop it first.");
  const run = await db.jobSearchRun.create({ data: { ...data, postedWithinDays: data.postedWithinDays ?? null } });
  await enqueueJobSearch(run.id);
  return run;
}

export async function cancelJobSearch(id: string) {
  const updated = await db.jobSearchRun.updateMany({ where: { id, status: { in: ["QUEUED", "RUNNING"] } }, data: { status: "CANCELLED", finishedAt: new Date(), error: "Stopped by administrator" } });
  if (!updated.count) throw new Error("This job search is already finished");
  return { cancelled: true };
}
