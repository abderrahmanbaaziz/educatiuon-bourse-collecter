import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { logger } from "@/lib/logger";
import { createAggressiveDiscovery } from "@/domain/aggressive/commands";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const campaigns = await db.aggressiveDiscovery.findMany({
      take: 20, orderBy: { createdAt: "desc" },
      include: {
        queries: { orderBy: { createdAt: "asc" }, take: 1000 },
        results: {
          orderBy: [{ occurrences: "desc" }, { createdAt: "asc" }], take: 200,
          include: { discoveryCrawlJob: { select: { status: true, error: true } }, aiCrawlJob: { select: { status: true, error: true, scholarships: { select: { id: true, title: true, status: true, rejectionReason: true, applicationUrl: true } } } } },
        },
      },
    });
    return NextResponse.json(campaigns);
  } catch (error) {
    logger.error({ err: error instanceof Error ? error.message : String(error) }, "Could not load aggressive discovery campaigns");
    return NextResponse.json({ error: "Could not load campaign history. Please try again." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try { return NextResponse.json(await createAggressiveDiscovery(await request.json()), { status: 201 }); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not start discovery" }, { status: 400 }); }
}
