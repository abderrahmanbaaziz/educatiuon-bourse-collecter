CREATE TYPE "AggressiveStatus" AS ENUM ('QUEUED', 'SEARCHING', 'CRAWLING', 'READY_FOR_AI', 'AI_RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED');
CREATE TYPE "AggressiveQueryStatus" AS ENUM ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED');

ALTER TABLE "CrawlJob" ADD COLUMN "aiEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "CrawlJob" ADD COLUMN "forceAiExtraction" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "AggressiveDiscovery" (
  "id" TEXT NOT NULL, "request" TEXT NOT NULL, "queryTarget" INTEGER NOT NULL, "engines" TEXT[] NOT NULL,
  "status" "AggressiveStatus" NOT NULL DEFAULT 'QUEUED', "generatedQueryCount" INTEGER NOT NULL DEFAULT 0,
  "executedQueryCount" INTEGER NOT NULL DEFAULT 0, "failedQueryCount" INTEGER NOT NULL DEFAULT 0,
  "resultCount" INTEGER NOT NULL DEFAULT 0, "uniqueUrlCount" INTEGER NOT NULL DEFAULT 0,
  "uniqueDomainCount" INTEGER NOT NULL DEFAULT 0, "crawlQueuedCount" INTEGER NOT NULL DEFAULT 0,
  "crawlCompletedCount" INTEGER NOT NULL DEFAULT 0, "aiQueuedCount" INTEGER NOT NULL DEFAULT 0,
  "aiCompletedCount" INTEGER NOT NULL DEFAULT 0, "startedAt" TIMESTAMP(3), "searchFinishedAt" TIMESTAMP(3),
  "crawlFinishedAt" TIMESTAMP(3), "aiApprovedAt" TIMESTAMP(3), "finishedAt" TIMESTAMP(3), "error" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AggressiveDiscovery_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "AggressiveQuery" (
  "id" TEXT NOT NULL, "aggressiveDiscoveryId" TEXT NOT NULL, "query" TEXT NOT NULL, "language" TEXT NOT NULL,
  "engine" TEXT NOT NULL, "status" "AggressiveQueryStatus" NOT NULL DEFAULT 'PENDING', "resultCount" INTEGER NOT NULL DEFAULT 0,
  "newUrlCount" INTEGER NOT NULL DEFAULT 0, "error" TEXT, "startedAt" TIMESTAMP(3), "finishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "AggressiveQuery_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "AggressiveResult" (
  "id" TEXT NOT NULL, "aggressiveDiscoveryId" TEXT NOT NULL, "url" TEXT NOT NULL, "canonicalUrl" TEXT NOT NULL,
  "domain" TEXT NOT NULL, "title" TEXT, "snippet" TEXT, "queryIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[], "occurrences" INTEGER NOT NULL DEFAULT 1, "crawlError" TEXT,
  "discoveryCrawlJobId" TEXT, "aiCrawlJobId" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "AggressiveResult_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AggressiveDiscovery_status_createdAt_idx" ON "AggressiveDiscovery"("status", "createdAt");
CREATE UNIQUE INDEX "AggressiveQuery_aggressiveDiscoveryId_query_key" ON "AggressiveQuery"("aggressiveDiscoveryId", "query");
CREATE INDEX "AggressiveQuery_aggressiveDiscoveryId_status_idx" ON "AggressiveQuery"("aggressiveDiscoveryId", "status");
CREATE UNIQUE INDEX "AggressiveResult_aggressiveDiscoveryId_canonicalUrl_key" ON "AggressiveResult"("aggressiveDiscoveryId", "canonicalUrl");
CREATE INDEX "AggressiveResult_aggressiveDiscoveryId_domain_idx" ON "AggressiveResult"("aggressiveDiscoveryId", "domain");
ALTER TABLE "AggressiveQuery" ADD CONSTRAINT "AggressiveQuery_aggressiveDiscoveryId_fkey" FOREIGN KEY ("aggressiveDiscoveryId") REFERENCES "AggressiveDiscovery"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AggressiveResult" ADD CONSTRAINT "AggressiveResult_aggressiveDiscoveryId_fkey" FOREIGN KEY ("aggressiveDiscoveryId") REFERENCES "AggressiveDiscovery"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AggressiveResult" ADD CONSTRAINT "AggressiveResult_discoveryCrawlJobId_fkey" FOREIGN KEY ("discoveryCrawlJobId") REFERENCES "CrawlJob"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AggressiveResult" ADD CONSTRAINT "AggressiveResult_aiCrawlJobId_fkey" FOREIGN KEY ("aiCrawlJobId") REFERENCES "CrawlJob"("id") ON DELETE SET NULL ON UPDATE CASCADE;
