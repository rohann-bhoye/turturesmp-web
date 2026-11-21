"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { MAX_MANUAL_PROOF_BYTES, UPI_REFERENCE_RE } from "@/lib/manual-payment";

export default function ManualPaymentProofForm({ orderId }: { orderId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");

    const form = event.currentTarget;
    const data = new FormData(form);
    const reference = String(data.get("utr") || "").trim();
    const file = data.get("proof");
    if (!UPI_REFERENCE_RE.test(reference)) {
      setError("Enter a UPI reference containing 6-64 letters, numbers or hyphens.");
      return;
    }
    if (!(file instanceof File) || file.size === 0) {
      setError("Choose a payment screenshot.");
      return;
    }
    if (file.size > MAX_MANUAL_PROOF_BYTES) {
      setError("The screenshot must be 2 MB or smaller.");
      return;
    }

    data.set("orderId", orderId);
    setBusy(true);
    try {
      const response = await fetch("/api/checkout/manual/submit", { method: "POST", body: data });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) {
        setError(result.error || "Could not submit the payment details.");
        setBusy(false);
        return;
      }
      setSubmitted(true);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
      setBusy(false);
    }
  }

  if (submitted) {
    return <p className="notice ok" role="status">Payment details submitted. An admin will verify the payment before delivery.</p>;
  }

  return (
    <form className="co-form" onSubmit={submit}>
      {error && <p className="notice err" role="alert">{error}</p>}
      <label className="field">
        <span>UPI reference / UTR</span>
        <input name="utr" required minLength={6} maxLength={64} pattern="[A-Za-z0-9-]{6,64}" autoComplete="off" />
      </label>
      <label className="field">
        <span>Payment screenshot</span>
        <input name="proof" type="file" accept="image/png,image/jpeg,image/webp" required />
        <small className="co-hint">PNG, JPEG or WebP; maximum 2 MB. Only store admins can view this image.</small>
      </label>
      <button className="btn gold co-pay" type="submit" disabled={busy}>
        {busy ? "Submitting..." : "Submit payment details"}
      </button>
    </form>
  );
}
