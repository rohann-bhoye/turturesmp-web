import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/server/db";
import { Player } from "@/server/models/Player";
import { getCurrentUser } from "@/server/session";
import { isEdition, validateMcName } from "@/server/checkout/validate";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const escapeRe = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const fail = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status });

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return fail("Please log in to continue.", 401);

  const editionValue = req.nextUrl.searchParams.get("edition");
  if (!isEdition(editionValue)) return fail("Choose Java or Bedrock edition.");
  const mcName = validateMcName(req.nextUrl.searchParams.get("name"), editionValue);
  if (!mcName) return fail("Enter a valid Minecraft username.");

  try {
    await connectDB();
    const editionFilter = editionValue === "java"
      ? { $or: [{ edition: "java" }, { edition: { $exists: false } }] }
      : { edition: "bedrock" };
    const player = await Player.findOne({
      name: new RegExp(`^${escapeRe(mcName)}$`, "i"),
      ...editionFilter,
    }).select("name").lean();

    return NextResponse.json({ ok: true, exists: !!player, name: player?.name ?? null }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("[checkout] player lookup failed:", error instanceof Error ? error.message : "unknown");
    return fail("Could not check this player right now.", 503);
  }
}
