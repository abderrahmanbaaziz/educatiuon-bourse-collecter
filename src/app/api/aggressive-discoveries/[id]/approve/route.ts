import { NextResponse } from "next/server";
import { approveAggressiveAi } from "@/domain/aggressive/commands";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try { return NextResponse.json(await approveAggressiveAi((await params).id)); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Approval failed" }, { status: 400 }); }
}
