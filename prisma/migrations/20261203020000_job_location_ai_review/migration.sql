ALTER TABLE "JobOpportunity"
  ADD COLUMN "experienceRequired" TEXT,
  ADD COLUMN "aiReviewed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "aiMatch" BOOLEAN,
  ADD COLUMN "aiReviewReason" TEXT;
