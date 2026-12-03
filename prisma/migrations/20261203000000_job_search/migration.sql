CREATE TYPE "JobSearchStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED');
CREATE TYPE "JobAccessStatus" AS ENUM ('INTERNATIONAL_FRIENDLY', 'RESTRICTED', 'UNKNOWN');

CREATE TABLE "JobSearchRun" (
  "id" TEXT NOT NULL,
  "query" TEXT NOT NULL,
  "locations" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "skills" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "workplaceTypes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "employmentTypes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "seniorityLevels" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "accessMode" TEXT NOT NULL DEFAULT 'PREFER',
  "postedWithinDays" INTEGER,
  "maxResults" INTEGER NOT NULL DEFAULT 50,
  "status" "JobSearchStatus" NOT NULL DEFAULT 'QUEUED',
  "paidSearchCount" INTEGER NOT NULL DEFAULT 0,
  "resultCount" INTEGER NOT NULL DEFAULT 0,
  "matchedCount" INTEGER NOT NULL DEFAULT 0,
  "rejectedCount" INTEGER NOT NULL DEFAULT 0,
  "newJobCount" INTEGER NOT NULL DEFAULT 0,
  "error" TEXT,
  "startedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "JobSearchRun_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "JobOpportunity" (
  "id" TEXT NOT NULL,
  "providerJobId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "company" TEXT NOT NULL,
  "location" TEXT,
  "source" TEXT,
  "description" TEXT,
  "shareUrl" TEXT,
  "applyUrl" TEXT,
  "applyOptions" JSONB NOT NULL,
  "extensions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "detectedExtensions" JSONB,
  "workplaceType" TEXT,
  "employmentType" TEXT,
  "seniorityLevel" TEXT,
  "postedAtLabel" TEXT,
  "techScore" INTEGER NOT NULL DEFAULT 0,
  "matchedSkills" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "accessStatus" "JobAccessStatus" NOT NULL DEFAULT 'UNKNOWN',
  "accessReason" TEXT,
  "visaSponsorship" BOOLEAN,
  "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "JobOpportunity_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "JobSearchResult" (
  "id" TEXT NOT NULL,
  "jobSearchRunId" TEXT NOT NULL,
  "jobId" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  "locationQuery" TEXT,
  "isNew" BOOLEAN NOT NULL DEFAULT false,
  "accepted" BOOLEAN NOT NULL DEFAULT true,
  "rejectionReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "JobSearchResult_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "JobSearchRun_status_createdAt_idx" ON "JobSearchRun"("status", "createdAt");
CREATE UNIQUE INDEX "JobOpportunity_providerJobId_key" ON "JobOpportunity"("providerJobId");
CREATE INDEX "JobOpportunity_lastSeenAt_idx" ON "JobOpportunity"("lastSeenAt");
CREATE INDEX "JobOpportunity_accessStatus_techScore_idx" ON "JobOpportunity"("accessStatus", "techScore");
CREATE UNIQUE INDEX "JobSearchResult_jobSearchRunId_jobId_key" ON "JobSearchResult"("jobSearchRunId", "jobId");
CREATE INDEX "JobSearchResult_jobSearchRunId_accepted_idx" ON "JobSearchResult"("jobSearchRunId", "accepted");
CREATE INDEX "JobSearchResult_jobId_idx" ON "JobSearchResult"("jobId");

ALTER TABLE "JobSearchResult" ADD CONSTRAINT "JobSearchResult_jobSearchRunId_fkey" FOREIGN KEY ("jobSearchRunId") REFERENCES "JobSearchRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "JobSearchResult" ADD CONSTRAINT "JobSearchResult_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "JobOpportunity"("id") ON DELETE CASCADE ON UPDATE CASCADE;
