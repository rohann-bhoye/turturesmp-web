import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/server/db";
import { Order } from "@/server/models/Store";
import { getCurrentUser } from "@/server/session";
import {
  getManualProofMimeType,
  isValidUpiReference,
  MAX_MANUAL_PROOF_BYTES,
  MAX_MANUAL_PROOF_SUBMISSIONS,
} from "@/server/checkout/manual-proof";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const fail = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status });

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return fail("Please log in to submit payment details.", 401);

  const contentLength = Number(req.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_MANUAL_PROOF_BYTES + 64 * 1024) {
    return fail("The screenshot must be 2 MB or smaller.", 413);
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail("Invalid upload request.");
  }

  const orderId = form.get("orderId");
  const referenceValue = form.get("utr");
  const file = form.get("proof");
  if (typeof orderId !== "string" || !/^[a-f0-9]{24}$/i.test(orderId)) return fail("Invalid order.");
  if (typeof referenceValue !== "string") return fail("Enter a valid UPI reference.");
  const utr = referenceValue.trim();
  if (!isValidUpiReference(utr)) return fail("Enter a UPI reference containing 6-64 letters, numbers or hyphens.");
  if (!file || typeof file === "string" || file.size === 0) return fail("Choose a payment screenshot.");
  if (file.size > MAX_MANUAL_PROOF_BYTES) return fail("The screenshot must be 2 MB or smaller.", 413);

  const bytes = Buffer.from(await file.arrayBuffer());
  const mimeType = getManualProofMimeType(bytes);
  if (!mimeType) return fail("Upload a PNG, JPEG or WebP image.");

  try {
    await connectDB();
    const order = await Order.findOne({
      _id: orderId,
      userId: user.id,
      provider: "manual",
      manualPaymentRequired: true,
      status: "pending",
      manualPaymentQrImageUrl: { $exists: true, $ne: "" },
      "manualPaymentProof.status": { $in: ["not_submitted", "rejected"] },
      "manualPaymentProof.submissionCount": { $lt: MAX_MANUAL_PROOF_SUBMISSIONS },
    }).select("_id");

    if (!order) {
      return fail("This order cannot accept a payment submission. Refresh the page or contact support.", 409);
    }

    const now = new Date();
    const updated = await Order.updateOne(
      {
        _id: order._id,
        userId: user.id,
        provider: "manual",
        manualPaymentRequired: true,
        status: "pending",
        "manualPaymentProof.status": { $in: ["not_submitted", "rejected"] },
        "manualPaymentProof.submissionCount": { $lt: MAX_MANUAL_PROOF_SUBMISSIONS },
      },
      {
        $set: {
          "manualPaymentProof.status": "submitted",
          "manualPaymentProof.utr": utr,
          "manualPaymentProof.mimeType": mimeType,
          "manualPaymentProof.image": bytes,
          "manualPaymentProof.submittedAt": now,
          "manualPaymentProof.reviewedAt": null,
          "manualPaymentProof.reviewedBy": null,
          "manualPaymentProof.rejectionReason": null,
        },
        $inc: { "manualPaymentProof.submissionCount": 1 },
        $push: { deliveryLog: { at: now, step: "manual payment proof submitted", ok: true, message: `UPI reference ${utr}` } },
      },
    );
    if (!updated.modifiedCount) return fail("This order was updated. Refresh the page and try again.", 409);

    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) {
    console.error("[manual payment] proof submission failed:", error instanceof Error ? error.message : "unknown");
    return fail("Could not save your payment details right now.", 503);
  }
}
