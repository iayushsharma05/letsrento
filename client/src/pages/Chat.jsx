import { useEffect, useState, useCallback, useMemo } from "react";
import { Navigate, useLocation, useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";
import { acceptOffer, confirmDeal, createDonationOrder, createOffer, getConfirmedDealContact, getConversations, getDeal, getDonationStatus, getMessages, rejectOffer, sendMessage, verifyDonationOrder } from "../services/propertyApi";
import { useAuth } from "../context/AuthContext";
import { BusyLabel, SkeletonRows } from "../components/LoadingStates";

const getStoredChat = () => {
  try {
    return JSON.parse(sessionStorage.getItem("letsrento_active_chat") || "null");
  } catch {
    sessionStorage.removeItem("letsrento_active_chat");
    return null;
  }
};

const Chat = () => {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const storedChat = useMemo(getStoredChat, []);
  const searchParticipant = searchParams.get("participant") || "";
  const propertyId = location.state?.propertyId || searchParams.get("propertyId") || storedChat?.propertyId;
  const { user } = useAuth();

  const [data, setData] = useState(null);
  const [loadingChat, setLoadingChat] = useState(true);
  const [chatError, setChatError] = useState("");
  const [conversations, setConversations] = useState([]);
  const [participant, setParticipant] = useState(location.state?.participant || searchParticipant || storedChat?.participant || "");
  const [deal, setDeal] = useState(null);
  const [confirmedContact, setConfirmedContact] = useState(null);
  const [donation, setDonation] = useState(null);
  const [donationLoading, setDonationLoading] = useState(false);
  const [donationStatusLoading, setDonationStatusLoading] = useState(false);
  const [confirmedContactLoading, setConfirmedContactLoading] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [offerAmount, setOfferAmount] = useState("");
  const [moveInDate, setMoveInDate] = useState("");
  const [offerNote, setOfferNote] = useState("");
  const [creatingOffer, setCreatingOffer] = useState(false);
  const [dealAction, setDealAction] = useState("");

  const isOwner = (user?.activeRole || user?.role) === "owner" || user?.role === "seller";
  const isDealConfirmed = deal?.status === "confirmed";
  const canCreateOffer = !isOwner && (!deal || deal.status === "rejected");
  const dealStatus = isDealConfirmed
    ? "Deal confirmed"
    : deal?.status === "accepted"
      ? isOwner ? "Offer accepted" : "Offer accepted — your confirmation is needed"
      : deal?.status === "rejected"
        ? "Offer declined"
        : deal?.status === "pending"
          ? isOwner ? "Offer needs your review" : "Offer sent — waiting for the owner"
          : "No offer yet";

  useEffect(() => {
    if (!isDealConfirmed || !deal?._id) {
      setDonation(null);
      setDonationStatusLoading(false);
      return undefined;
    }

    let active = true;
    setDonationStatusLoading(true);
    const orderId = searchParams.get("cashfree_order_id") || searchParams.get("order_id");
    const loadDonation = orderId
      ? verifyDonationOrder(orderId)
      : getDonationStatus(deal._id);
    loadDonation
      .then((result) => {
        if (!active) return;
        setDonation(result.donation || null);
        if (result.donation?.status === "paid") {
          toast.success("Your optional donation was received.");
          window.dispatchEvent(new Event("letsrento:notifications-updated"));
        }
      })
      .catch((error) => {
        if (active) toast.error(error.response?.data?.message || "Could not verify donation status.");
      })
      .finally(() => {
        if (active) setDonationStatusLoading(false);
      });

    return () => { active = false; };
  }, [deal?._id, isDealConfirmed, searchParams]);

  useEffect(() => {
    if (!isDealConfirmed) {
      setConfirmedContact(null);
      setConfirmedContactLoading(false);
      return undefined;
    }

    let active = true;
    setConfirmedContact(null);
    setConfirmedContactLoading(true);
    getConfirmedDealContact(propertyId, isOwner ? participant : undefined)
      .then((result) => {
        if (active) setConfirmedContact(result.contact);
      })
      .catch((error) => {
        if (active) toast.error(error.response?.data?.message || "Could not load confirmed deal contact");
      })
      .finally(() => {
        if (active) setConfirmedContactLoading(false);
      });

    return () => { active = false; };
  }, [isDealConfirmed, propertyId, participant, isOwner]);

  const loadChatData = useCallback(async (selectedParticipant) => {
    setLoadingChat(true);
    setChatError("");
    setConfirmedContact(null);
    setData(null);
    setDeal(null);
    try {
      const messagesRes = await getMessages(propertyId, selectedParticipant);
      setData(messagesRes);
      try {
        const dealRes = await getDeal(propertyId, isOwner ? selectedParticipant : undefined);
        setDeal(dealRes.deal);
      } catch {
        setDeal(null);
        toast.error("Messages loaded, but offer details could not be loaded.");
      }
    } catch {
      setChatError("Could not open this conversation.");
    } finally {
      setLoadingChat(false);
    }
  }, [propertyId, isOwner]);

  // Orchestrates initial setup for buyers and sellers
  useEffect(() => {
    if (!propertyId) return;
    const initializeChat = async () => {
      setLoadingChat(true);
      setData(null);
      setDeal(null);
      let selectedParticipant = location.state?.participant || searchParticipant || storedChat?.participant || "";

      if (isOwner) {
        try {
          const { conversations: allConversations } = await getConversations();
          const relevant = allConversations.filter((c) => c.propertyId === propertyId);
          setConversations(relevant);

          if (!selectedParticipant && relevant.length > 0) {
            selectedParticipant = relevant[0].participant._id;
          }
        } catch {
          toast.error("Could not load your conversations");
        }
      }

      setParticipant(selectedParticipant);
      loadChatData(selectedParticipant);
    };

    initializeChat();
  }, [propertyId, isOwner, location.key, location.state, searchParticipant, storedChat, loadChatData]);

  useEffect(() => {
    if (!propertyId || (isOwner && !participant)) return undefined;
    let active = true;
    let refreshErrorShown = false;
    const refreshMessages = async () => {
      try {
        const result = await getMessages(propertyId, participant);
        if (!active) return;
        refreshErrorShown = false;
        setData((current) => {
          const messages = new Map((current?.messages || []).map((message) => [message._id, message]));
          result.messages.forEach((message) => messages.set(message._id, message));
          return {
            ...result,
            messages: [...messages.values()].sort((first, second) => new Date(first.createdAt) - new Date(second.createdAt)),
          };
        });
      } catch {
        if (active && !refreshErrorShown) {
          toast.error("Could not refresh messages. Retrying…");
          refreshErrorShown = true;
        }
      }
    };
    const timer = window.setInterval(refreshMessages, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [propertyId, participant, isOwner]);

  useEffect(() => {
    if (propertyId) sessionStorage.setItem("letsrento_active_chat", JSON.stringify({ propertyId, participant }));
  }, [propertyId, participant]);

  const handleParticipantChange = (event) => {
    const nextParticipant = event.target.value;
    setParticipant(nextParticipant);
    loadChatData(nextParticipant);
  };

  const handleSendMessage = async (event) => {
    event.preventDefault();
    if (!text.trim()) return;

    try {
      setSending(true);
      const result = await sendMessage(propertyId, { text, recipient: participant });
      setData((current) => ({
        ...current,
        messages: [...current.messages, result.message],
      }));
      setText("");
      window.dispatchEvent(new Event("letsrento:notifications-updated"));
      if (result.notificationWarning) toast.error(result.notificationWarning);
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not send message");
    } finally {
      setSending(false);
    }
  };

  const handleConfirmDeal = async () => {
    try {
      setDealAction("confirm");
      const result = await confirmDeal(propertyId);
      setDeal(result.deal);
      if (result.notificationWarning) toast.error(result.notificationWarning);
      toast.success(result.message);
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not confirm deal");
    } finally {
      setDealAction("");
    }
  };

  const handleDonation = async (amount) => {
    try {
      setDonationLoading(true);
      const order = await createDonationOrder(deal._id, amount);
      setDonation(order.donation || null);
      const { load: loadCashfree } = await import("@cashfreepayments/cashfree-js");
      const cashfree = await loadCashfree({ mode: "sandbox" });
      if (!cashfree) throw new Error("Cashfree checkout could not be loaded. Please try again.");
      await cashfree.checkout({
        paymentSessionId: order.paymentSessionId,
        redirectTarget: "_self",
      });
    } catch (error) {
      toast.error(error.response?.data?.message || error.message || "Could not start donation checkout.");
    } finally {
      setDonationLoading(false);
    }
  };

  const handleOfferDecision = async (accept) => {
    try {
      setDealAction(accept ? "accept" : "reject");
      const result = await (accept ? acceptOffer : rejectOffer)(propertyId, participant);
      setDeal(result.deal);
      if (result.notificationWarning) toast.error(result.notificationWarning);
      toast.success(result.message);
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not update this offer");
    } finally {
      setDealAction("");
    }
  };

  const handleCreateOffer = async (event) => {
    event.preventDefault();
    if (!offerAmount) return toast.error("Enter an offer amount.");
    try {
      setCreatingOffer(true);
      const result = await createOffer(propertyId, { offerAmount, moveInDate, offerNote });
      setDeal(result.deal);
      if (result.notificationWarning) toast.error(result.notificationWarning);
      toast.success(result.message);
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not create offer");
    } finally {
      setCreatingOffer(false);
    }
  };

  if (!propertyId) return <Navigate to="/messages" replace />;
  if (!data && loadingChat) {
    return (
      <main className="dashboard-page">
        <div className="container py-5">
          <div className="skeleton skeleton-title mb-4" style={{ height: "40px", width: "300px", borderRadius: "8px" }} />
          <SkeletonRows count={5} className="chat-skeleton-list" />
        </div>
      </main>
    );
  }
  if (!data) {
    return (
      <main className="dashboard-page">
        <div className="container py-5" role="alert">
          <p>{chatError || "This conversation could not be loaded."}</p>
          <button type="button" className="btn btn-primary" onClick={() => loadChatData(participant)} disabled={loadingChat}>
            <BusyLabel busy={loadingChat} label="Retrying…">Retry</BusyLabel>
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="dashboard-page chat-page bg-light-subtle min-vh-100">
      <div className="container py-5" style={{ maxWidth: "900px" }}>
        
        {/* Header Block */}
        <header className="d-flex flex-column flex-md-row justify-content-between align-items-start align-items-md-center gap-3 mb-4">
          <div>
            <span className="badge bg-primary-subtle text-primary text-uppercase px-3 py-1.5 rounded-pill fw-semibold mb-2 d-inline-block" style={{ fontSize: "0.75rem" }}>
              Private Negotiation
            </span>
            <h1 className="h3 fw-bold text-dark m-0">{data.property.title}</h1>
          </div>
          
          {isOwner && conversations.length > 1 && (
            <div className="d-flex align-items-center gap-2">
              <span className="text-muted small fw-medium text-nowrap">Chatting with:</span>
              <select 
                className="form-select border-0 shadow-sm rounded-3 px-3 py-2 fw-medium" 
                style={{ minWidth: "180px", fontSize: "0.9rem", backgroundColor: "#fff" }}
                value={participant} 
                onChange={handleParticipantChange}
                disabled={loadingChat}
              >
                {conversations.map((item) => (
                  <option key={item.participant._id} value={item.participant._id}>
                    {item.participant.firstName} {item.participant.lastName}
                  </option>
                ))}
              </select>
            </div>
          )}
        </header>

        {/* Premium Integrated Chat & Action Card */}
        <div className="card border-0 shadow-sm rounded-4 overflow-hidden bg-white">
          
          <section className={`p-4 border-bottom ${isDealConfirmed ? "bg-success-subtle" : "bg-primary-subtle"}`}>
            <div className="d-flex flex-column flex-md-row justify-content-between gap-3">
              <div>
                <span className="text-uppercase small fw-semibold text-secondary">Rental offer</span>
                <h2 className="h5 fw-bold mt-1 mb-1">{dealStatus}</h2>
                <p className="small text-secondary mb-0">
                  {isDealConfirmed
                    ? "The renter confirmed the offer. This listing is no longer available."
                    : deal?.status === "accepted"
                      ? isOwner ? "Waiting for the renter to confirm the deal." : "Review the accepted terms, then confirm to finalize."
                      : deal?.status === "rejected"
                        ? isOwner ? "The renter can discuss a new amount and send another offer." : "You can discuss another amount and send a new offer."
                        : deal?.status === "pending"
                          ? isOwner ? "Review the renter's offer and accept or decline it." : "The owner will review your offer. You can continue chatting meanwhile."
                          : isOwner ? "A renter can submit an offer after reviewing the property." : "Create an offer when you are ready. The owner will review it before any deal is confirmed."}
                </p>
                {!isDealConfirmed && <p className="small text-secondary mt-2 mb-0">Contact numbers are shared only after both parties confirm the deal.</p>}
              </div>

              {deal?.offerAmount && (
                <div className="d-flex flex-wrap gap-2 align-items-start">
                  <span className="badge text-bg-white border fs-6 px-3 py-2">
                    ₹{Number(deal.offerAmount).toLocaleString("en-IN")}
                  </span>
                  {deal.moveInDate && (
                    <span className="badge text-bg-white border px-3 py-2">
                      Move-in {new Date(deal.moveInDate).toLocaleDateString()}
                    </span>
                  )}
                </div>
              )}
            </div>

            {deal?.offerNote && (
              <p className="small bg-white rounded-3 p-3 mt-3 mb-0">{deal.offerNote}</p>
            )}

            {isDealConfirmed && confirmedContactLoading && <SkeletonRows count={1} />}
            {isDealConfirmed && confirmedContact && (
              <div className="confirmed-contact mt-3 p-3 bg-white rounded-3 border">
                <span className="d-block text-uppercase small fw-semibold text-secondary mb-1">
                  {isOwner ? "Renter contact" : "Owner contact"}
                </span>
                <strong className="me-2">{confirmedContact.name || "Deal participant"}</strong>
                <a href={`tel:${confirmedContact.phone}`} className="fw-semibold text-decoration-none">
                  <i className="bi bi-telephone me-1" />{confirmedContact.phone}
                </a>
              </div>
            )}

            {isDealConfirmed && (
              <div className="mt-3 p-3 bg-white rounded-3 border">
                <h3 className="h6 fw-bold mb-1"><i className="bi bi-heart text-danger me-1" />Optional donation to LetsRento</h3>
                <p className="small text-secondary mb-2">A voluntary contribution only; no payment is required to confirm the rental.</p>
                {donationStatusLoading ? (
                  <SkeletonRows count={1} />
                ) : donation?.status === "paid" ? (
                  <p className="text-success fw-semibold mb-0">Thank you. Your ₹{Number(donation.amount).toLocaleString("en-IN")} donation was received.</p>
                ) : (
                  <div className="d-flex flex-wrap gap-2">
                    {(donation?.status === "pending" ? [donation.amount] : [500, 1000, 1500, 2000]).map((amount) => (
                      <button
                        key={amount}
                        type="button"
                        className="btn btn-outline-primary btn-sm"
                        disabled={donationLoading || donationStatusLoading}
                        onClick={() => handleDonation(amount)}
                      >
                        <BusyLabel busy={donationLoading} label="Starting checkout…">
                          {donation?.status === "pending" ? `Continue ₹${Number(amount).toLocaleString("en-IN")} donation` : `Donate ₹${Number(amount).toLocaleString("en-IN")}`}
                        </BusyLabel>
                      </button>
                    ))}
                    {donation?.status === "failed" && <span className="small text-secondary align-self-center">The previous checkout did not complete. You can try again.</span>}
                  </div>
                )}
              </div>
            )}

            {canCreateOffer && (
              <form className="row g-2 mt-2" onSubmit={handleCreateOffer}>
                <div className="col-12 col-sm-4">
                  <label className="form-label small fw-semibold" htmlFor="offer-amount">Monthly rent offer (₹)</label>
                  <input id="offer-amount" type="number" min="1" className="form-control" value={offerAmount} onChange={(event) => setOfferAmount(event.target.value)} required />
                </div>
                <div className="col-12 col-sm-4">
                  <label className="form-label small fw-semibold" htmlFor="offer-move-in">Preferred move-in date</label>
                  <input id="offer-move-in" type="date" className="form-control" value={moveInDate} onChange={(event) => setMoveInDate(event.target.value)} />
                </div>
                <div className="col-12 col-sm-4">
                  <label className="form-label small fw-semibold" htmlFor="offer-note">Note (optional)</label>
                  <input id="offer-note" type="text" maxLength="500" className="form-control" value={offerNote} onChange={(event) => setOfferNote(event.target.value)} placeholder="Add a short note" />
                </div>
                <div className="col-12">
                  <button className="btn btn-primary rounded-3 px-4" disabled={creatingOffer}>
                    <BusyLabel busy={creatingOffer} label="Sending offer…">Send rental offer</BusyLabel>
                  </button>
                </div>
              </form>
            )}

            {isOwner && deal?.status === "pending" && (
              <div className="d-flex flex-wrap gap-2 mt-3">
                <button className="btn btn-success" disabled={Boolean(dealAction) || !participant} onClick={() => handleOfferDecision(true)}>
                  <BusyLabel busy={dealAction === "accept"} label="Accepting…">Accept offer</BusyLabel>
                </button>
                <button className="btn btn-outline-danger" disabled={Boolean(dealAction) || !participant} onClick={() => handleOfferDecision(false)}>
                  <BusyLabel busy={dealAction === "reject"} label="Declining…">Decline</BusyLabel>
                </button>
              </div>
            )}

            {!isOwner && deal?.status === "accepted" && (
              <button className="btn btn-success mt-3" disabled={Boolean(dealAction)} onClick={handleConfirmDeal}>
                <BusyLabel busy={dealAction === "confirm"} label="Confirming…">Confirm accepted offer</BusyLabel>
              </button>
            )}
          </section>

          {/* 2. Messages Canvas */}
          <div className="chat-messages p-4 bg-light-subtle d-flex flex-column gap-3 overflow-y-auto" style={{ height: "450px" }}>
            {data.messages.length ? (
              data.messages.map((message) => {
                const isMine = message.sender._id === user.id;
                // Safely extract delivery/seen receipts state
                const isSeen = message.seen || message.isRead || false;

                return (
                  <div 
                    key={message._id} 
                    className={`d-flex flex-column ${isMine ? "align-items-end" : "align-items-start"}`}
                  >
                    {/* Modern Clean Chat Bubbles */}
                    <div 
                      className={`px-3.5 py-2.5 rounded-4 max-w-md ${
                        isMine 
                          ? "bg-primary text-white bg-gradient rounded-tr-none" 
                          : "bg-white text-dark shadow-sm border border-light-subtle rounded-tl-none"
                      }`}
                      style={{ maxWidth: "75%", fontSize: "0.95rem" }}
                    >
                      {!isMine && (
                        <span className="d-block small text-primary fw-bold mb-1" style={{ fontSize: "0.75rem" }}>
                          {message.sender.firstName}
                        </span>
                      )}
                      <p className="m-0 leading-normal" style={{ whiteSpace: "pre-wrap" }}>
                        {message.text}
                      </p>
                    </div>

                    {/* Metadata & Receipt Status Panel */}
                    <div className="d-flex align-items-center gap-1.5 mt-1 px-1">
                      <span className="text-muted" style={{ fontSize: "0.7rem" }}>
                        {new Date(message.createdAt || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      
                      {/* WhatsApp styled status tick icons */}
                      {isMine && (
                        <span style={{ fontSize: "1rem", lineHeight: 1 }}>
                          {isSeen ? (
                            <i className="bi bi-check-all text-info" title="Read/Seen" />
                          ) : (
                            <i className="bi bi-check text-muted" title="Delivered" />
                          )}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="my-auto text-center py-5">
                <div className="text-muted opacity-40 mb-3">
                  <i className="bi bi-chat-left-heart fs-1" />
                </div>
                <p className="fw-semibold text-secondary m-0">No Messages Yet</p>
                <p className="small text-muted">Send an instant inquiry to establish negotiations.</p>
              </div>
            )}
          </div>

          {/* 3. Input Dashboard Footer */}
          <div className="p-3 bg-white border-top">
            <form className="input-group" onSubmit={handleSendMessage}>
              <input
                className="form-control border-light-subtle bg-light-subtle rounded-start-3 px-3"
                style={{ fontSize: "0.95rem" }}
                value={text}
                disabled={isDealConfirmed}
                onChange={(event) => setText(event.target.value)}
                maxLength="1000"
                placeholder={isDealConfirmed ? "This negotiation has concluded." : "Type your message here..."}
              />
              <button 
                className="btn btn-primary px-4 rounded-end-3 d-flex align-items-center justify-content-center" 
                type="submit"
                disabled={sending || isDealConfirmed || !text.trim()} 
                aria-label="Send message"
              >
                {sending ? (
                  <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true" />
                ) : (
                  <i className="bi bi-send-fill" />
                )}
              </button>
            </form>
          </div>

        </div>
      </div>
    </main>
  );
};

export default Chat;