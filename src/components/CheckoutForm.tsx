"use client";
import { useEffect, useState } from "react";

type Props = {
  slug: string;
  productName: string;
  price: { inr: string; usd: string };
  razorpayEnabled: boolean;
  manualUpiEnabled: boolean;
  usdEnabled: boolean;
  defaultName?: string;
  cancelled?: boolean;
};

type RazorpayParams = Record<string, unknown>;
type PlayerCheck = { key: string; status: "found" | "not_found" | "error"; name?: string };
declare global {
  interface Window {
    Razorpay?: new (opts: RazorpayParams) => { open: () => void; on: (ev: string, cb: () => void) => void };
  }
}

const NAME_JAVA = /^[A-Za-z0-9_]{3,16}$/;
const NAME_BEDROCK = /^\.?[A-Za-z0-9_ ]{3,16}$/;

function loadRazorpay(): Promise<boolean> {
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.async = true;
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
}

export default function CheckoutForm({ slug, productName, price, razorpayEnabled, manualUpiEnabled, usdEnabled, defaultName, cancelled }: Props) {
  const inrEnabled = razorpayEnabled || manualUpiEnabled;
  const [edition, setEdition] = useState<"java" | "bedrock">("java");
  const [currency, setCurrency] = useState<"INR" | "USD">(inrEnabled || !usdEnabled ? "INR" : "USD");
  const [paymentMethod, setPaymentMethod] = useState<"gateway" | "manual_upi">(manualUpiEnabled && !razorpayEnabled ? "manual_upi" : "gateway");
  const [mcName, setMcName] = useState(defaultName || "");
  const [playerCheck, setPlayerCheck] = useState<PlayerCheck | null>(null);
  const [coupon, setCoupon] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(cancelled ? "Payment was cancelled. You have not been charged." : "");

  // Razorpay's script is only needed (and only loaded) for the Razorpay option.
  useEffect(() => {
    if (currency === "INR" && paymentMethod === "gateway" && razorpayEnabled) void loadRazorpay();
  }, [currency, paymentMethod, razorpayEnabled]);

  const nameOk = (edition === "bedrock" ? NAME_BEDROCK : NAME_JAVA).test(mcName.trim());
  const playerCheckKey = `${edition}:${mcName.trim().toLowerCase()}`;
  const playerCheckStatus = playerCheck?.key === playerCheckKey
    ? playerCheck.status
    : nameOk ? "checking" : "idle";

  useEffect(() => {
    const checkedName = mcName.trim();
    if (!nameOk) return;

    const key = `${edition}:${checkedName.toLowerCase()}`;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const query = new URLSearchParams({ name: checkedName, edition });
        const response = await fetch(`/api/checkout/player-check?${query}`, { cache: "no-store", signal: controller.signal });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.ok) {
          setPlayerCheck({ key, status: "error" });
          return;
        }
        setPlayerCheck({
          key,
          status: result.exists ? "found" : "not_found",
          name: result.name || undefined,
        });
      } catch {
        if (!controller.signal.aborted) setPlayerCheck({ key, status: "error" });
      }
    }, 350);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [edition, mcName, nameOk]);

  const enabled = currency === "INR"
    ? paymentMethod === "manual_upi" ? manualUpiEnabled : razorpayEnabled
    : usdEnabled;
  const paymentHint = !inrEnabled && !usdEnabled
    ? "Checkout is disabled until a Turture-approved payment method is configured."
    : currency === "INR"
      ? paymentMethod === "manual_upi"
        ? manualUpiEnabled
          ? "Pay by UPI and submit your reference and screenshot. An admin verifies payment before delivery."
          : "Manual UPI is disabled until a Turture-approved QR is configured."
        : razorpayEnabled
          ? "UPI, cards and net banking via Razorpay."
          : "No approved INR payment method is configured yet."
      : usdEnabled
        ? "Card payment via Stripe."
        : "USD payment is unavailable right now.";
  const finePrint = !enabled
    ? "No payment can be made right now."
    : `${currency === "INR" && paymentMethod === "manual_upi"
      ? "Manual UPI orders are delivered after an admin confirms the payment in the bank account."
      : "Delivered automatically to your account after payment."} By paying you agree to the server rules.`;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (!nameOk) {
      setError(edition === "bedrock" ? "Bedrock names are 3-16 letters, numbers, underscores or spaces (may start with a dot)." : "Java names are 3-16 letters, numbers or underscores.");
      return;
    }
    if (playerCheckStatus !== "found") {
      setError(playerCheckStatus === "not_found"
        ? "That player was not found on the server. Join Turture SMP once and try again."
        : "Wait for the server to verify this Minecraft username before continuing.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/checkout/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, mcName: mcName.trim(), edition, currency, paymentMethod: currency === "INR" ? paymentMethod : "gateway", coupon: coupon.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        window.location.href = `/login?next=${encodeURIComponent(`/store/checkout/${slug}`)}`;
        return;
      }
      if (!res.ok || !data.ok) {
        setError(data.error || "Could not start the payment.");
        setBusy(false);
        return;
      }
      if (data.provider === "stripe") {
        window.location.href = data.url;
        return;
      }
      if (data.provider === "manual") {
        window.location.href = data.paymentUrl;
        return;
      }
      if (!(await loadRazorpay()) || !window.Razorpay) {
        setError("Could not load the payment window. Check your connection and try again.");
        setBusy(false);
        return;
      }
      const orderNo: string = data.orderNo;
      const rz = new window.Razorpay({
        ...data.razorpay,
        handler: async (r: Record<string, string>) => {
          try {
            await fetch("/api/checkout/razorpay-verify", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(r),
            });
          } catch {
            /* the webhook will still confirm the payment */
          }
          window.location.href = `/store/success?order=${encodeURIComponent(orderNo)}`;
        },
        modal: { ondismiss: () => setBusy(false) },
      });
      rz.on("payment.failed", () => {
        setError("The payment failed. You can try again.");
        setBusy(false);
      });
      rz.open();
    } catch {
      setError("Network error. Please try again.");
      setBusy(false);
    }
  }

  return (
    <form className="co-form" onSubmit={submit} noValidate>
      {error && <p className="notice err" role="alert">{error}</p>}

      <div className="field">
        <span>Edition</span>
        <div className="co-choice" role="group" aria-label="Minecraft edition">
          {(["java", "bedrock"] as const).map((ed) => (
            <button type="button" key={ed} className={edition === ed ? "on" : ""} aria-pressed={edition === ed} onClick={() => { setEdition(ed); setError(""); }}>
              {ed === "java" ? "Java" : "Bedrock"}
            </button>
          ))}
        </div>
      </div>

      <label className="field">
        <span>Minecraft username</span>
        <input
          value={mcName}
          onChange={(e) => { setMcName(e.target.value); setError(""); }}
          placeholder={edition === "bedrock" ? ".YourGamertag" : "Steve"}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={17}
          required
          aria-invalid={mcName.length > 0 && (!nameOk || playerCheckStatus === "not_found")}
        />
        {mcName.length > 0 && !nameOk && <small className="co-hint err">Check the spelling: this must match your in-game name exactly.</small>}
        {nameOk && playerCheckStatus === "checking" && <small className="co-hint">Checking this username on Turture SMP...</small>}
        {nameOk && playerCheckStatus === "found" && <small className="co-hint">Player found as {playerCheck?.name}. The order will be delivered to this player.</small>}
        {nameOk && playerCheckStatus === "not_found" && <small className="co-hint err">Player not found. Join Turture SMP once and wait for player sync before buying.</small>}
        {nameOk && playerCheckStatus === "error" && <small className="co-hint err">Could not verify the player right now. Try again shortly.</small>}
      </label>

      <div className="field">
        <span>Pay in</span>
        <div className="co-choice" role="group" aria-label="Currency">
          <button type="button" className={currency === "INR" ? "on" : ""} aria-pressed={currency === "INR"} disabled={!inrEnabled} onClick={() => setCurrency("INR")}>
            INR {price.inr}
          </button>
          <button type="button" className={currency === "USD" ? "on" : ""} aria-pressed={currency === "USD"} disabled={!usdEnabled} onClick={() => setCurrency("USD")}>
            USD {price.usd}
          </button>
        </div>
        {currency === "INR" && razorpayEnabled && manualUpiEnabled && (
          <div className="co-choice" role="group" aria-label="INR payment method">
            <button type="button" className={paymentMethod === "gateway" ? "on" : ""} aria-pressed={paymentMethod === "gateway"} onClick={() => setPaymentMethod("gateway")}>Razorpay</button>
            <button type="button" className={paymentMethod === "manual_upi" ? "on" : ""} aria-pressed={paymentMethod === "manual_upi"} onClick={() => setPaymentMethod("manual_upi")}>Manual UPI</button>
          </div>
        )}
        <small className="co-hint">{paymentHint}</small>
      </div>

      <label className="field">
        <span>Coupon code (optional)</span>
        <input value={coupon} onChange={(e) => setCoupon(e.target.value.toUpperCase())} placeholder="SUMMER10" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={40} />
        <small className="co-hint">The discount is applied and checked when you continue to payment.</small>
      </label>

      <button className="btn gold co-pay" type="submit" disabled={busy || !enabled || !nameOk || playerCheckStatus !== "found"}>
        {busy
          ? "Starting payment..."
          : !enabled
            ? !inrEnabled && !usdEnabled ? "Payments not configured" : "Not available right now"
            : !nameOk
              ? "Enter a valid Minecraft username"
              : playerCheckStatus === "checking"
                ? "Checking player..."
                : playerCheckStatus === "not_found"
                  ? "Player not found"
                  : playerCheckStatus === "error"
                    ? "Player check unavailable"
                    : paymentMethod === "manual_upi" && currency === "INR"
                      ? "Continue to UPI QR"
                      : `Pay for ${productName}`}
      </button>
      <p className="co-fine muted">{finePrint}</p>
    </form>
  );
}
