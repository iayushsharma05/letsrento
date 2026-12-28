import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { verifyDonationOrder } from "../services/propertyApi";
import { chatPath } from "./Threads";

export default function PaymentReturn() {
  const location = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const orderId = location.state?.orderId || params.get("cashfree_order_id") || params.get("order_id");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(Boolean(orderId));
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (location.search) {
      navigate("/payments", { replace: true, state: orderId ? { orderId } : null });
      return;
    }
    if (!orderId) {
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(true);
    setError("");
    verifyDonationOrder(orderId)
      .then((response) => {
        if (active) setResult(response);
      })
      .catch((requestError) => {
        if (active) setError(requestError.response?.data?.message || "Could not verify this payment.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [attempt, location.search, navigate, orderId]);

  const donation = result?.donation;
  const returnContext = result?.returnContext;

  return <main className="lr-space">
    <section className="lr-panel lr-empty" aria-live="polite">
      {loading
        ? <><span className="spinner-border" role="status" /><h1>Verifying payment</h1><p>Checking the payment status securely with Cashfree.</p></>
        : error
          ? <><i className="bi bi-exclamation-circle" /><h1>Payment status unavailable</h1><p role="alert">{error}</p>
            <button type="button" className="lr-action" onClick={() => setAttempt((value) => value + 1)}>Try again</button></>
          : donation
            ? <><i className={"bi " + (donation.status === "paid" ? "bi-check-circle-fill" : "bi-hourglass-split")} />
              <h1>{donation.status === "paid" ? "Payment received" : "Payment is processing"}</h1>
              <p>{donation.status === "paid"
                ? `Your optional ₹${Number(donation.amount).toLocaleString("en-IN")} donation was verified.`
                : "Cashfree has not confirmed this payment yet. You can check again shortly."}</p>
              {returnContext?.propertyId && <Link className="lr-action" to={chatPath(returnContext.propertyId, returnContext.participantId)}>Return to conversation</Link>}
              {donation.status !== "paid" && <button type="button" className="lr-action" onClick={() => setAttempt((value) => value + 1)}>Check again</button>}</>
            : <><i className="bi bi-credit-card" /><h1>Payments</h1><p>No payment return is waiting to be verified.</p></>}
      {!loading && <Link to="/messages">Back to messages</Link>}
    </section>
  </main>;
}
