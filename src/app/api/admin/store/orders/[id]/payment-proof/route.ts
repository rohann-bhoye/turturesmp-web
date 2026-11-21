import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/server/db";
import { Order } from "@/server/models/Store";
import { getCurrentUser } from "@/server/session";
import { hasRole } from "@/server/roles";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Unauthorized", { status: 401 });
  if (!hasRole(user.role, "admin")) return new NextResponse("Forbidden", { status: 403 });

  const { id } = await params;
  if (!/^[a-f0-9]{24}$/i.test(id)) return new NextResponse("Not found", { status: 404 });

  await connectDB();
  const order = await Order.findOne({ _id: id, manualPaymentRequired: true })
    .select("manualPaymentProof.image manualPaymentProof.mimeType")
    .exec();
  const image = order?.manualPaymentProof?.image;
  const mimeType = order?.manualPaymentProof?.mimeType;
  if (!image || !mimeType || !["image/jpeg", "image/png", "image/webp"].includes(mimeType)) {
    return new NextResponse("Not found", { status: 404 });
  }

  return new NextResponse(new Uint8Array(image), {
    headers: {
      "Content-Type": mimeType,
      "Content-Disposition": "inline",
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
