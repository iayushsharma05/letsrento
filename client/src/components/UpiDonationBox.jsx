import { useEffect, useState } from "react";
import QRCode from "qrcode";
import toast from "react-hot-toast";
import { createUpiDonation, getDonationStatus, submitUpiUtr } from "../services/propertyApi";
import { BusyLabel } from "./LoadingStates";

const PRESET_AMOUNTS = [500, 1000, 1500, 2000];
const MIN_AMOUNT = 1;
const MAX_AMOUNT = 100000;

export default function UpiDonationBox({
  dealId,
  donation,
  initialUpi,
  upiConfigured,
  onUpdate,
}) {
  const [upi, setUpi] = useState(initialUpi || null);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [customAmount, setCustomAmount] = useState(
    initialUpi?.amount ? String(initialUpi.amount) : "500"
  );
  const [utr, setUtr] = useState("");
  const [generatingQr, setGeneratingQr] = useState(false);
  const [submittingUtr, setSubmittingUtr] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setUpi(initialUpi || null);
  }, [initialUpi]);

  useEffect(() => {
    if (!upi?.upiUri) {
      setQrDataUrl("");
      return undefined;
    }
    let active = true;
    QRCode.toDataURL(upi.upiUri, {
      width: 220,
      margin: 2,
      errorCorrectionLevel: "M",
      color: { dark: "#102941", light: "#ffffff" },
    })
      .then((url) => { if (active) setQrDataUrl(url); })
      .catch(() => { if (active) setQrDataUrl(""); });
    return () => { active = false; };
  }, [upi?.upiUri]);

  const startUpi = async (amountValue) => {
    const amount = Number(amountValue);
    if (!Number.isInteger(amount) || amount < MIN_AMOUNT || amount > MAX_AMOUNT) {
      setError(`Enter a whole rupee amount between ₹${MIN_AMOUNT} and ₹${MAX_AMOUNT.toLocaleString("en-IN")}.`);
      return;
    }
    try {
      setGeneratingQr(true);
      setError("");
      setCustomAmount(String(amount));
      const result = await createUpiDonation(dealId, amount);
      setUpi(result.upi || null);
      onUpdate?.(result.donation || null, result.upi || null);
    } catch (err) {
      const message = err.response?.data?.message || "Could not generate UPI QR code.";
      setError(message);
      toast.error(message);
    } finally {
      setGeneratingQr(false);
    }
  };

  const handleAmountSubmit = (event) => {
    event.preventDefault();
    startUpi(customAmount);
  };

  const copyValue = async (label, value) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copied.`);
    } catch {
      toast.error(`Could not copy ${label.toLowerCase()}.`);
    }
  };

  const handleUtrSubmit = async (event) => {
    event.preventDefault();
    const cleaned = utr.replace(/\s+/g, "").toUpperCase();
    if (!/^[A-Z0-9]{10,22}$/.test(cleaned)) {
      setError("Enter a valid 12-digit UPI UTR / transaction reference number (10–22 letters or digits).");
      return;
    }
    try {
      setSubmittingUtr(true);
      setError("");
      const result = await submitUpiUtr(dealId, cleaned);
      setUtr("");
      onUpdate?.(result.donation || null, null);
      window.dispatchEvent(new Event("letsrento:notifications-updated"));
      toast.success(result.message || "UTR submitted for verification.");
    } catch (err) {
      const message = err.response?.data?.message || "Could not submit UTR.";
      setError(message);
      toast.error(message);
    } finally {
      setSubmittingUtr(false);
    }
  };

  const checkStatus = async () => {
    try {
      setCheckingStatus(true);
      const result = await getDonationStatus(dealId);
      const next = result.donation || null;
      onUpdate?.(next, result.upi || null);
      if (next?.status === "paid") {
        window.dispatchEvent(new Event("letsrento:notifications-updated"));
        toast.success("Payment verified! Thank you for supporting LetsRento.");
      } else if (next?.status === "rejected") {
        toast.error("Submission was rejected. Check the reason and resubmit.");
      } else {
        toast("Still awaiting admin verification.", { icon: "⏳" });
      }
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not check payment status.");
    } finally {
      setCheckingStatus(false);
    }
  };

  if (donation?.status === "paid") {
    const verifiedDate = donation.verifiedAt || donation.paidAt;
    return (
      <div className="upi-status-card upi-status-card--paid" role="status">
        <i className="bi bi-check-circle-fill" />
        <div>
          <strong>Payment verified</strong>
          <p className="mb-1 small">
            Thank you! Your ₹{Number(donation.amount).toLocaleString("en-IN")} donation was confirmed.
          </p>
          <div className="upi-receipt-meta">
            <span>Method: <strong>{(donation.paymentMethod || "upi").toUpperCase()}</strong></span>
            {donation.utr && <span>UTR: <code>{donation.utr}</code></span>}
            {donation.upiReference && <span>Ref: <code>{donation.upiReference}</code></span>}
            {verifiedDate && <span>Verified: {new Date(verifiedDate).toLocaleString("en-IN")}</span>}
          </div>
        </div>
      </div>
    );
  }

  if (!upiConfigured) {
    return (
      <div className="upi-box-notice" role="status">
        <i className="bi bi-info-circle me-2" />
        Direct UPI is not configured on the server yet. Set <code>UPI_ID</code> (and optional <code>UPI_PAYEE_NAME</code>) in <code>server/.env</code> to enable zero-fee UPI QR payments.
      </div>
    );
  }

  if (donation?.status === "pending_verification" && donation?.paymentMethod === "upi") {
    return (
      <div className="upi-status-card upi-status-card--pending" role="status">
        <i className="bi bi-hourglass-split" />
        <div>
          <strong>Awaiting verification</strong>
          <p className="mb-1 small">
            ₹{Number(donation.amount).toLocaleString("en-IN")} · UTR: <code>{donation.utr}</code>
          </p>
          <small className="d-block mb-2">
            This updates automatically as soon as an admin approves it against the bank statement.
          </small>
          <button
            type="button"
            className="btn btn-outline-primary btn-sm"
            onClick={checkStatus}
            disabled={checkingStatus}
          >
            <BusyLabel busy={checkingStatus} label="Checking…">
              <i className="bi bi-arrow-clockwise me-1" /> Check status
            </BusyLabel>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="upi-donation-box">
      {donation?.status === "rejected" && donation?.paymentMethod === "upi" && (
        <div className="alert alert-warning py-2 px-3 small mb-2" role="alert">
          <i className="bi bi-exclamation-triangle me-1" />
          Previous UTR <code>{donation.utr}</code> could not be verified.
          {donation.rejectionReason && ` Reason: ${donation.rejectionReason}`} You can submit a corrected UTR or generate a new QR.
        </div>
      )}

      {!upi ? (
        <form onSubmit={handleAmountSubmit} className="upi-amount-form">
          <div className="d-flex flex-wrap gap-2 mb-2">
            {PRESET_AMOUNTS.map((amount) => (
              <button
                key={amount}
                type="button"
                className={`btn btn-sm ${Number(customAmount) === amount ? "btn-primary" : "btn-outline-primary"}`}
                disabled={generatingQr}
                onClick={() => {
                  setCustomAmount(String(amount));
                  if (error) setError("");
                }}
              >
                ₹{amount.toLocaleString("en-IN")}
              </button>
            ))}
          </div>
          <label htmlFor={`upi-amount-${dealId}`} className="small fw-semibold mb-1 d-block">
            Or enter any custom amount (₹{MIN_AMOUNT} – ₹{MAX_AMOUNT.toLocaleString("en-IN")}):
          </label>
          <div className="upi-inline-row">
            <input
              id={`upi-amount-${dealId}`}
              type="number"
              min={MIN_AMOUNT}
              max={MAX_AMOUNT}
              step="1"
              inputMode="numeric"
              className="form-control form-control-sm"
              placeholder="Enter amount (₹)"
              value={customAmount}
              onChange={(event) => {
                setCustomAmount(event.target.value);
                if (error) setError("");
              }}
            />
            <button type="submit" className="btn btn-primary btn-sm text-nowrap" disabled={generatingQr}>
              <BusyLabel busy={generatingQr} label="Generating…">
                Generate QR
              </BusyLabel>
            </button>
          </div>
        </form>
      ) : (
        <div className="upi-qr-panel">
          <div className="upi-qr-image-wrap">
            {qrDataUrl ? (
              <img src={qrDataUrl} alt={`UPI QR code for ₹${upi.amount}`} className="upi-qr-image" />
            ) : (
              <div className="upi-qr-placeholder">Generating QR…</div>
            )}
            <a href={upi.upiUri} className="btn btn-primary btn-sm w-100 mt-2">
              <i className="bi bi-phone me-1" /> Open UPI App
            </a>
          </div>

          <div className="upi-qr-details">
            <p className="mb-1 fw-bold">
              Scan &amp; pay ₹{Number(upi.amount).toLocaleString("en-IN")} <span className="badge text-bg-success ms-1">0% fee</span>
            </p>
            <p className="small text-secondary mb-2">Pay via Google Pay, PhonePe, Paytm, BHIM, or any UPI app.</p>

            <div className="upi-copy-row">
              <span><strong>UPI ID:</strong> <code>{upi.upiId}</code></span>
              <button type="button" className="btn btn-light btn-sm" onClick={() => copyValue("UPI ID", upi.upiId)}>
                <i className="bi bi-clipboard" />
              </button>
            </div>
            <div className="upi-copy-row">
              <span><strong>Ref:</strong> <code>{upi.reference}</code></span>
              <button type="button" className="btn btn-light btn-sm" onClick={() => copyValue("Reference", upi.reference)}>
                <i className="bi bi-clipboard" />
              </button>
            </div>

            <form onSubmit={handleUtrSubmit} className="upi-utr-form mt-3">
              <label htmlFor={`utr-input-${dealId}`} className="small fw-bold mb-1 d-block">
                After paying, enter your 12-digit UTR / transaction ID:
              </label>
              <div className="upi-inline-row">
                <input
                  id={`utr-input-${dealId}`}
                  type="text"
                  className="form-control form-control-sm"
                  placeholder="e.g. 436512345678"
                  value={utr}
                  onChange={(event) => {
                    setUtr(event.target.value);
                    if (error) setError("");
                  }}
                  maxLength={24}
                  autoComplete="off"
                />
                <button type="submit" className="btn btn-primary btn-sm text-nowrap" disabled={submittingUtr}>
                  <BusyLabel busy={submittingUtr} label="Submitting…">Submit UTR</BusyLabel>
                </button>
              </div>
              <small className="text-secondary d-block mt-1">
                Payments are never marked paid automatically; an admin verifies each UTR against our bank statement.
              </small>
            </form>

            <button
              type="button"
              className="btn btn-link btn-sm px-0 mt-1"
              onClick={() => setUpi(null)}
            >
              Change amount
            </button>
          </div>
        </div>
      )}

      {error && <p className="text-danger small mt-2 mb-0" role="alert">{error}</p>}
    </div>
  );
}
