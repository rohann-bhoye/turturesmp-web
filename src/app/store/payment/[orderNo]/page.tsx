import Image from "next/image";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import AutoRefresh from "@/components/AutoRefresh";
import ManualPaymentProofForm from "@/components/ManualPaymentProofForm";
import PageShell from "@/components/PageShell";
import { connectDB } from "@/server/db";
import { Order } from "@/server/models/Store";
import { getCurrentUser } from "@/server/session";
import { MAX_MANUAL_PROOF_SUBMISSIONS } from "@/server/checkout/manual-proof";
import { formatMoney } from "@/server/checkout/validate";
import "../../checkout.css";

export const metadata = { title: "UPI payment — Turture SMP", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function ManualPaymentPage({ params }: { params: Promise<{ orderNo: string }> }) {
  const { orderNo } = await params;
  if (!/^[A-Za-z0-9-]{6,40}$/.test(orderNo)) notFound();

  const user = await getCurrentUser().catch(() => null);
  if (!user) redirect(`/login?next=${encodeURIComponent(`/store/payment/${orderNo}`)}`);

  await connectDB();
  const order = await Order.findOne({
    orderNo,
    userId: user.id,
    provider: "manual",
    manualPaymentRequired: true,
  }).select("-manualPaymentProof.image").lean();
  if (!order) notFound();

  const proofStatus = order.manualPaymentProof?.status || "not_submitted";
  const submissionCount = order.manualPaymentProof?.submissionCount || 0;
  const canSubmit = order.status === "pending"
    && proofStatus !== "submitted"
    && submissionCount < MAX_MANUAL_PROOF_SUBMISSIONS
    && !!order.manualPaymentQrImageUrl;
  const itemName = order.items[0]?.name || order.items[0]?.slug || "Store item";
  const qrExtension = order.manualPaymentQrImageUrl?.match(/\.(png|jpe?g|webp)$/i)?.[0] || ".jpeg";

  return (
    <PageShell title="Manual UPI payment" intro={`Order ${order.orderNo}`} art="diamond">
      {(order.status === "pending" || order.status === "paid") && <AutoRefresh every={6000} max={30} />}
      <div className="co-wrap co-manual-payment">
        <section className="card co-card">
          <h2>{itemName}</h2>
          <p className="muted">Player: <b>{order.mcName}</b></p>
          <p className="co-manual-total">Amount to pay: <b>{formatMoney(order.total, "INR")}</b></p>

          {order.status === "pending" && order.manualPaymentQrImageUrl ? (
            <>
              {proofStatus === "submitted" ? (
                <div className="notice ok" role="status">
                  Payment details received. An admin will verify the payment in the bank account before delivery.
                </div>
              ) : canSubmit ? (
                <>
                  <p>Scan the QR code using your UPI app, enter the exact amount shown above, and include order {order.orderNo} in the payment note if your app allows it. Check the recipient name before authorizing payment.</p>
                  <div className="co-manual-qr">
                    <Image src={order.manualPaymentQrImageUrl} alt="UPI payment QR image" width={655} height={747} unoptimized />
                  </div>
                  <div className="co-image-actions">
                    <a className="co-image-link" href={order.manualPaymentQrImageUrl} target="_blank" rel="noopener noreferrer">Open full-size QR image</a>
                    <a className="btn ghost sm" href={order.manualPaymentQrImageUrl} download={`turture-upi-qr${qrExtension}`}>Download QR image</a>
                  </div>
                  {proofStatus === "rejected" && (
                    <p className="notice err" role="alert">
                      The previous submission was not accepted{order.manualPaymentProof?.rejectionReason ? `: ${order.manualPaymentProof.rejectionReason}` : "."} You can submit corrected details.
                    </p>
                  )}
                  <ManualPaymentProofForm orderId={String(order._id)} />
                </>
              ) : (
                <p className="notice err" role="alert">The maximum number of payment submissions has been reached. Contact store support.</p>
              )}
            </>
          ) : order.status === "pending" ? (
            <p className="notice err" role="alert">Payment instructions are unavailable. Do not send payment; contact store support.</p>
          ) : order.status === "paid" || order.status === "delivered" ? (
            <p className="notice ok" role="status">Payment confirmed. Your order is {order.status}.</p>
          ) : order.status === "failed" && order.paidAt ? (
            <p className="notice err" role="alert">Payment was confirmed, but delivery failed. Contact store staff with order {order.orderNo}.</p>
          ) : (
            <p className="notice err" role="status">This order is {order.status} and cannot accept a payment.</p>
          )}

          <Link className="back muted" href="/store">← Back to the store</Link>
        </section>
      </div>
    </PageShell>
  );
}
