import { NextResponse } from "next/server";
import { cancelAggressiveDiscovery } from "@/domain/aggressive/commands";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try { return NextResponse.json(await cancelAggressiveDiscovery((await params).id)); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Stop failed" }, { status: 400 }); }
}
