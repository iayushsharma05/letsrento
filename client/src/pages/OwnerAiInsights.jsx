import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { askOwnerAi, getOwnerAiInsights } from "../services/propertyApi";
import { BusyLabel, SkeletonRows } from "../components/LoadingStates";
import { MiniHomeRating } from "../components/HomeRating";
import "./OwnerAiInsights.css";

const QUICK_QUESTIONS = [
  "How many beds are empty?",
  "How many rooms are empty?",
  "Which property has the most views?",
  "How many people messaged me?",
  "Show my pending offers",
  "What is my occupancy rate?",
  "What is my estimated monthly revenue?",
  "Which sharing type has the most empty beds?",
];

export default function OwnerAiInsights() {
  const [insights, setInsights] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState(null);
  const [askError, setAskError] = useState("");

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const data = await getOwnerAiInsights();
      setInsights(data);
    } catch (err) {
      setError(err.response?.data?.message || "Could not load your property insights.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const submitQuestion = async (rawQuestion) => {
    const q = String(rawQuestion || "").trim();
    if (!q) {
      setAskError("Ask anything about your properties, views, messages, rooms, or beds.");
      return;
    }
    try {
      setAsking(true);
      setAskError("");
      setQuestion(q);
      const res = await askOwnerAi(q);
      setAnswer(res);
    } catch (err) {
      setAskError(err.response?.data?.message || "Could not answer your question right now.");
    } finally {
      setAsking(false);
    }
  };

  const totals = insights?.totals;
  const properties = insights?.properties || [];
  const suggestions = insights?.suggestions || [];

  return (
    <main className="dashboard-page">
      <div className="container py-4 py-lg-5 owner-ai-page">
        <header className="owner-ai-header">
          <div>
            <p className="eyebrow">Owner AI insights</p>
            <h1>Your properties at a glance</h1>
            <p className="owner-ai-lead">
              Live views, renter inquiries, room &amp; bed availability, and answers computed strictly from your MongoDB listings—never guessed.
            </p>
          </div>
          <button type="button" className="btn btn-outline-primary btn-sm" onClick={load} disabled={loading}>
            <i className="bi bi-arrow-clockwise me-1" /> Refresh data
          </button>
        </header>

        {/* AI Ask Bar */}
        <section className="owner-ai-ask-card" aria-label="Ask Owner AI">
          <div className="owner-ai-ask-head">
            <h2><i className="bi bi-stars me-1" /> Ask anything about your properties</h2>
            <span className="location-chip location-chip--subtle">Real-time database facts</span>
          </div>
          <form
            className="owner-ai-ask-form"
            onSubmit={(event) => {
              event.preventDefault();
              submitQuestion(question);
            }}
          >
            <textarea
              value={question}
              onChange={(event) => {
                setQuestion(event.target.value);
                if (askError) setAskError("");
              }}
              placeholder="e.g. How many beds are empty? Which property got the most views?"
              rows={2}
              maxLength={400}
            />
            <button type="submit" className="btn btn-primary" disabled={asking}>
              <BusyLabel busy={asking} label="Analyzing…">
                <i className="bi bi-send-fill me-1" /> Ask AI
              </BusyLabel>
            </button>
          </form>

          <div className="owner-ai-chips" aria-label="Quick questions">
            {QUICK_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                className="owner-ai-chip"
                disabled={asking}
                onClick={() => submitQuestion(q)}
              >
                {q}
              </button>
            ))}
          </div>

          {askError && <div className="alert alert-danger mt-3 mb-0 py-2" role="alert">{askError}</div>}

          {answer && (
            <div className="owner-ai-answer" role="status" aria-live="polite">
              <div className="owner-ai-answer-top">
                <span className="location-chip location-chip--mode">
                  <i className={`bi ${answer.parserMode === "ai" ? "bi-cpu" : "bi-lightning-charge-fill"}`} />
                  {answer.parserMode === "ai" ? "AI summary" : "Instant data answer"}
                </span>
                {answer.matchedProperty && (
                  <Link className="btn btn-outline-primary btn-sm" to={`/properties/${answer.matchedProperty._id}`}>
                    Open {answer.matchedProperty.title}
                  </Link>
                )}
              </div>
              <p className="owner-ai-answer-text">{answer.answer}</p>
              {answer.dataCards?.length > 0 && (
                <div className="owner-ai-answer-cards">
                  {answer.dataCards.map((card) => (
                    <div className="owner-ai-mini-stat" key={card.label}>
                      <span>{card.label}</span>
                      <strong>{card.value}</strong>
                      {card.sub && <small>{card.sub}</small>}
                    </div>
                  ))}
                </div>
              )}
              {answer.highlights?.length > 0 && (
                <ul className="owner-ai-highlights">
                  {answer.highlights.map((line) => <li key={line}>{line}</li>)}
                </ul>
              )}
              {answer.aiFallbackReason && (
                <small className="text-secondary d-block mt-2">{answer.aiFallbackReason}</small>
              )}
            </div>
          )}
        </section>

        {error && <div className="alert alert-danger mt-3" role="alert">{error}</div>}

        {loading ? (
          <section className="lr-panel p-4 mt-3"><SkeletonRows count={4} /></section>
        ) : !totals ? null : (
          <>
            {/* Portfolio KPIs */}
            <section className="owner-ai-kpis" aria-label="Portfolio analytics">
              <div className="owner-ai-kpi">
                <i className="bi bi-eye" />
                <span>Total views</span>
                <strong>{totals.totalViews.toLocaleString("en-IN")}</strong>
                <small>{totals.totalProperties} {totals.totalProperties === 1 ? "listing" : "listings"}</small>
              </div>
              <div className="owner-ai-kpi">
                <i className="bi bi-people" />
                <span>People reached</span>
                <strong>{totals.uniquePeopleReached.toLocaleString("en-IN")}</strong>
                <small>{totals.totalMessages} incoming msgs</small>
              </div>
              <div className="owner-ai-kpi owner-ai-kpi--accent">
                <i className="bi bi-door-open" />
                <span>Empty beds</span>
                <strong>{totals.emptyBeds}</strong>
                <small>of {totals.totalBeds} assigned beds</small>
              </div>
              <div className="owner-ai-kpi">
                <i className="bi bi-grid" />
                <span>Empty rooms</span>
                <strong>{totals.emptyRooms}</strong>
                <small>
                  {totals.unassignedRooms > 0
                    ? `${totals.unassignedRooms} unassigned · ${totals.totalRooms} total`
                    : `${totals.fullRooms} full · ${totals.totalRooms} total`}
                </small>
              </div>
              <div className="owner-ai-kpi">
                <i className="bi bi-pie-chart" />
                <span>Occupancy</span>
                <strong>{totals.occupancyRate}%</strong>
                <small>{totals.occupiedBeds} occupied beds</small>
              </div>
              <div className="owner-ai-kpi">
                <i className="bi bi-currency-rupee" />
                <span>Est. monthly rent</span>
                <strong>₹{Number(totals.estimatedMonthlyRevenue).toLocaleString("en-IN")}</strong>
                <small>{totals.confirmedDeals} confirmed · {totals.pendingOffers} pending</small>
              </div>
            </section>

            {/* Actionable suggestions */}
            {suggestions.length > 0 && (
              <section className="owner-ai-panel" aria-label="Smart suggestions">
                <h2>Smart insights</h2>
                <div className="owner-ai-suggestions">
                  {suggestions.map((item) => (
                    <Link key={item.title} to={item.to} className={`owner-ai-suggestion owner-ai-suggestion--${item.tone}`}>
                      <i className={`bi ${item.tone === "action" ? "bi-bell-fill" : item.tone === "info" ? "bi-info-circle-fill" : "bi-lightbulb-fill"}`} />
                      <div>
                        <strong>{item.title}</strong>
                        <p>{item.text}</p>
                      </div>
                      <i className="bi bi-chevron-right ms-auto" />
                    </Link>
                  ))}
                </div>
              </section>
            )}

            {/* Per-property analytics cards */}
            <section className="owner-ai-panel" aria-label="Per-property breakdown">
              <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                <h2 className="mb-0">Property breakdown ({properties.length})</h2>
                <Link className="btn btn-primary btn-sm" to="/seller/new-property">
                  <i className="bi bi-plus-lg me-1" /> Add listing
                </Link>
              </div>

              {properties.length === 0 ? (
                <div className="lr-empty">
                  <i className="bi bi-house-add" />
                  <h3>No properties yet</h3>
                  <p>List your first PG or rental home to unlock live analytics and AI Q&amp;A.</p>
                </div>
              ) : (
                <div className="owner-ai-prop-grid">
                  {properties.map((prop) => {
                    const inv = prop.inventory;
                    return (
                      <article className="owner-ai-prop-card" key={prop._id}>
                        <div className="owner-ai-prop-top">
                          <div>
                            <span className="owner-ai-prop-type">{prop.propertyType} · {prop.locality || prop.city}</span>
                            <h3>{prop.title}</h3>
                          </div>
                          <MiniHomeRating average={prop.ratingAverage} count={prop.ratingCount} />
                        </div>

                        <div className="owner-ai-prop-metrics">
                          <div><span>Views</span><strong>{prop.views}</strong></div>
                          <div><span>Reached</span><strong>{prop.peopleReached}</strong></div>
                          <div><span>Msgs</span><strong>{prop.messagesReceived}</strong></div>
                          <div><span>Inquiry %</span><strong>{prop.conversionRate}%</strong></div>
                        </div>

                        <div className="owner-ai-occupancy">
                          <div className="d-flex justify-content-between small mb-1">
                            <span>
                              {prop.propertyType === "PG"
                                ? `${inv.emptyBeds} empty beds · ${inv.emptyRooms} empty rooms`
                                : (prop.isAvailable ? "Available" : "Booked")}
                            </span>
                            <strong>{inv.occupancyRate}% full</strong>
                          </div>
                          <div className="owner-ai-bar-track">
                            <div className="owner-ai-bar-fill" style={{ width: `${inv.occupancyRate}%` }} />
                          </div>
                          {inv.unassignedRooms > 0 && (
                            <small className="text-secondary d-block mt-1">
                              {inv.unassignedRooms} unassigned room(s) ready for any sharing type
                            </small>
                          )}
                        </div>

                        <div className="owner-ai-prop-deals">
                          <span><strong>{prop.deals.pending}</strong> pending</span>
                          <span><strong>{prop.deals.accepted}</strong> accepted</span>
                          <span><strong>{prop.deals.confirmed}</strong> confirmed</span>
                          {prop.estimatedMonthlyRevenue > 0 && (
                            <span className="ms-auto">₹{prop.estimatedMonthlyRevenue.toLocaleString("en-IN")}/mo</span>
                          )}
                        </div>

                        <div className="owner-ai-prop-actions">
                          {prop.propertyType === "PG" && inv.hasPhysicalInventory && (
                            <Link className="btn btn-primary btn-sm" to={`/seller/properties/${prop._id}/rooms`}>
                              Manage rooms
                            </Link>
                          )}
                          <Link className="btn btn-outline-primary btn-sm" to={`/seller/properties/${prop._id}/edit`}>
                            Edit
                          </Link>
                          <Link className="btn btn-light btn-sm" to={`/properties/${prop._id}`}>
                            View
                          </Link>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
