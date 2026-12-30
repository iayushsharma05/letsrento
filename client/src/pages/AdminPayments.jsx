import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { listAdminDonations, verifyAdminUpiDonation } from "../services/propertyApi";
import { BusyLabel, SkeletonRows } from "../components/LoadingStates";

const TABS = [
  ["pending_verification", "Pending verification"],
  ["paid", "Paid"],
  ["rejected", "Rejected"],
  ["all", "All"],
];

export default function AdminPayments() {
  const [status, setStatus] = useState("pending_verification");
  const [donations, setDonations] = useState([]);
  const [upiConfigured, setUpiConfigured] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const [rejectReasons, setRejectReasons] = useState({});

  const load = useCallback(async (targetStatus) => {
    try {
      setLoading(true);
      setError("");
      const data = await listAdminDonations(targetStatus);
      setDonations(data.donations || []);
      setUpiConfigured(Boolean(data.upiConfigured));
    } catch (err) {
      setError(err.response?.data?.message || "Could not load donations.");
      setDonations([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(status);
  }, [load, status]);

  const handleDecision = async (donationId, action) => {
    try {
      setBusyId(donationId);
      const reason = action === "reject" ? (rejectReasons[donationId] || "").trim() : "";
      const result = await verifyAdminUpiDonation(donationId, action, reason);
      toast.success(result.message || "Updated.");
      await load(status);
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not update donation status.");
    } finally {
      setBusyId("");
    }
  };

  return (
    <main className="dashboard-page">
      <div className="container py-4 py-lg-5" style={{ maxWidth: 1050 }}>
        <p className="eyebrow">Admin payments</p>
        <h1>UPI &amp; donation verification</h1>
        <p className="location-lead mb-3">
          Match each submitted UTR against your bank/UPI app statement before approving.
        </p>

        {!upiConfigured && (
          <div className="alert alert-warning" role="status">
            <code>UPI_ID</code> is not set in <code>server/.env</code>. Users cannot generate new UPI QR codes until configured.
          </div>
        )}

        <div className="d-flex flex-wrap gap-2 mb-3" role="tablist" aria-label="Filter donations">
          {TABS.map(([value, label]) => (
            <button
              type="button"
              key={value}
              role="tab"
              aria-selected={status === value}
              className={`btn btn-sm ${status === value ? "btn-primary" : "btn-outline-primary"}`}
              onClick={() => setStatus(value)}
            >
              {label}
            </button>
          ))}
        </div>

        {error && <div className="alert alert-danger" role="alert">{error}</div>}

        {loading ? (
          <div className="lr-panel p-3"><SkeletonRows count={3} /></div>
        ) : error ? null : donations.length === 0 ? (
          <section className="lr-panel lr-empty">
            <i className="bi bi-check2-circle" />
            <h2>No donations in this tab</h2>
            <p>Submitted UPI UTR references waiting for verification will appear here.</p>
          </section>
        ) : (
          <div className="d-grid gap-3">
            {donations.map((item) => (
              <article className="lr-panel p-3" key={item._id}>
                <div className="d-flex flex-wrap justify-content-between align-items-start gap-2">
                  <div>
                    <h2 className="h6 fw-bold mb-1">
                      ₹{Number(item.amount).toLocaleString("en-IN")} · {(item.paymentMethod || "cashfree").toUpperCase()}
                      <span className={`badge ms-2 ${
                        item.status === "paid" ? "text-bg-success"
                          : item.status === "pending_verification" ? "text-bg-warning"
                            : item.status === "rejected" ? "text-bg-danger"
                              : "text-bg-secondary"
                      }`}>
                        {item.status.replaceAll("_", " ")}
                      </span>
                    </h2>
                    <p className="small text-secondary mb-1">
                      <strong>Donor:</strong> {item.donor?.name || "Unknown"}
                      {item.donor?.email && ` (${item.donor.email})`}
                      {item.donor?.phone && ` · ${item.donor.phone}`}
                    </p>
                    <p className="small text-secondary mb-1">
                      <strong>Property:</strong> {item.property?.title || "—"}
                      {item.property?.city && `, ${item.property.city}`}
                    </p>
                    {item.upiReference && (
                      <p className="small mb-1"><strong>Ref:</strong> <code>{item.upiReference}</code></p>
                    )}
                    {item.utr && (
                      <p className="small mb-1"><strong>UTR:</strong> <code>{item.utr}</code></p>
                    )}
                    {item.rejectionReason && (
                      <p className="small text-danger mb-1"><strong>Rejection reason:</strong> {item.rejectionReason}</p>
                    )}
                    <small className="text-secondary">
                      Submitted: {new Date(item.utrSubmittedAt || item.createdAt).toLocaleString("en-IN")}
                    </small>
                  </div>

                  {item.paymentMethod === "upi" && item.status === "pending_verification" && (
                    <div className="d-grid gap-2" style={{ minWidth: 250 }}>
                      <input
                        type="text"
                        className="form-control form-control-sm"
                        placeholder="Optional rejection reason"
                        value={rejectReasons[item._id] || ""}
                        onChange={(event) => setRejectReasons((current) => ({ ...current, [item._id]: event.target.value }))}
                        maxLength={300}
                      />
                      <div className="d-flex gap-2">
                        <button
                          type="button"
                          className="btn btn-success btn-sm flex-fill"
                          disabled={busyId === item._id}
                          onClick={() => handleDecision(item._id, "approve")}
                        >
                          <BusyLabel busy={busyId === item._id} label="Saving…">Approve</BusyLabel>
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline-danger btn-sm flex-fill"
                          disabled={busyId === item._id}
                          onClick={() => handleDecision(item._id, "reject")}
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
