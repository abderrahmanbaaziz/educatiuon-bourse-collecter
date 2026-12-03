import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { createJobSearch } from "@/domain/jobs/commands";

export const dynamic = "force-dynamic";

export async function GET() {
  const runs = await db.jobSearchRun.findMany({
    take: 20, orderBy: { createdAt: "desc" },
    include: { results: { orderBy: { position: "asc" }, take: 250, include: { job: true } } },
  });
  return NextResponse.json(runs);
}

export async function POST(request: Request) {
  try { return NextResponse.json(await createJobSearch(await request.json()), { status: 201 }); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not start job search" }, { status: 400 }); }
}
