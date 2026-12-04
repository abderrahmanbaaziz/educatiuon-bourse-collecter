import { z } from "zod";
import { invokeStructuredAI } from "@/domain/ai/client";

const jobFilterReviewSchema = z.object({
  location_matches: z.boolean(),
  internationally_eligible: z.boolean(),
  confidence: z.enum(["HIGH", "MEDIUM", "LOW"]),
  reason: z.string().min(1).max(500),
  seniority: z.string().nullable(),
  workplace_type: z.string().nullable(),
  experience_required: z.string().nullable(),
  skills: z.array(z.string()).max(20),
});

export type JobFilterReview = z.infer<typeof jobFilterReviewSchema>;

export async function reviewAmbiguousJobLocation(input: {
  title: string;
  company: string;
  listingLocation?: string | null;
  requestedLocations: string[];
  description?: string | null;
  extensions: string[];
}) {
  return invokeStructuredAI(
    "JOB_FILTER_REVIEW",
    "Review a job listing as a cautious recruitment analyst. Decide whether its stated city, province, country, remote scope, or explicit international eligibility satisfies at least one requested country. Remote alone is not worldwide: accept remote scope only when the listing says anywhere, worldwide, global, location-independent, or otherwise explicitly includes the requested country. Explicit country, region, timezone, residency, or work-authorization restrictions override generic remote wording. Use the title, structured location, description, and extensions together. Do not infer eligibility from silence. Return LOW confidence when evidence is missing or contradictory.",
    input,
    jobFilterReviewSchema,
    { timeoutMs: 20_000 },
  );
}

