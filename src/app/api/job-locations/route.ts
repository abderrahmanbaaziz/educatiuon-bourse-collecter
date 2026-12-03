import { NextResponse } from "next/server";
import { countryOptions } from "@/domain/jobs/locations";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(countryOptions);
}
