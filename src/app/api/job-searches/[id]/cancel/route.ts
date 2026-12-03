import { NextResponse } from "next/server";
import { cancelJobSearch } from "@/domain/jobs/commands";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try { const { id } = await params; return NextResponse.json(await cancelJobSearch(id)); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not stop job search" }, { status: 400 }); }
}
