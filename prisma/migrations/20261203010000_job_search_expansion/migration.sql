ALTER TABLE "JobSearchRun" ADD COLUMN "completionNote" TEXT;
ALTER TABLE "JobOpportunity" ADD COLUMN "canonicalUrl" TEXT;

UPDATE "JobOpportunity"
SET "canonicalUrl" = lower(regexp_replace(split_part(COALESCE("applyUrl", "shareUrl"), '#', 1), '/+$', ''))
WHERE COALESCE("applyUrl", "shareUrl") IS NOT NULL;

CREATE INDEX "JobOpportunity_canonicalUrl_idx" ON "JobOpportunity"("canonicalUrl");
