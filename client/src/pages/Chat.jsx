import { useEffect, useState, useCallback, useRef, useLayoutEffect } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";
import { acceptOffer, cancelPgBooking, confirmDeal, createDonationOrder, createOffer, getConfirmedDealContact, getConversations, getDeal, getDonationStatus, getMessageImage, getMessages, getProperty, rejectOffer, sendMessage } from "../services/propertyApi";
import { useAuth } from "../context/AuthContext";
import { BusyLabel, SkeletonRows } from "../components/LoadingStates";
import UpiDonationBox from "../components/UpiDonationBox";
import { useLiveRefresh } from "../services/live";
import { Avatar, MessageReceipt, nameOf, rent, chatPath, moveDate } from "./Threads";
import { useSeenMessages } from "./useSeenMessages";
import VerifiedBadge from "../components/VerifiedBadge";

function Chat() {
  const location = useLocation();
  const navigate = useNavigate();
  const state = location.state && typeof location.state === "object" ? location.state : {};
  const [params] = useSearchParams();
  const { user } = useAuth();
  const propertyId = state?.propertyId || params.get("propertyId");
  const participant = state?.participant || params.get("participant") || "";
  const paymentOrderId = state?.cashfreeOrderId || params.get("cashfree_order_id") || params.get("order_id");
  if (!propertyId) return <Navigate to="/messages" replace />;
  const bookPg = Boolean(state?.bookPg || params.get("action") === "book");
  const chatParams = new URLSearchParams({ propertyId });
  if (participant) chatParams.set("participant", participant);
  const canonicalSearch = `?${chatParams.toString()}`;
  if (location.search !== canonicalSearch) {
    return <Navigate to={{ pathname: "/messages/chat", search: canonicalSearch }} replace state={{
      propertyId,
      participant,
      ...(bookPg ? { bookPg: true } : {}),
      ...(paymentOrderId ? { cashfreeOrderId: paymentOrderId } : {}),
    }} />;
  }
  return <Conversation
    key={[user.id, propertyId, participant].join("-")}
    user={user}
    propertyId={propertyId}
    participant={participant}
    bookPg={bookPg}
    showDetails={Boolean(paymentOrderId)}
  />;
}

const mergeMessages = (current, incoming) => {
  const messages = new Map(current.map((message) => [message._id, message]));
  incoming.forEach((message) => {
    const previous = messages.get(message._id);
    // A slow send response or poll must not undo a newer receipt.
    if (previous?.seenAt || (previous?.deliveredAt && !message.seenAt)) return;
    messages.set(message._id, message);
  });
  return [...messages.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a._id.localeCompare(b._id));
};

const latestChange = (messages, since = "") => messages.reduce((latest, message) => {
  const changed = message.updatedAt || message.createdAt;
  return changed > latest ? changed : latest;
}, since);
const sharingLabel = { single: "Single", double: "Double", triple: "Three", quadruple: "Four" };
const sharingPeople = { single: 1, double: 2, triple: 3, quadruple: 4 };
const canJoinSharingOption = (room, sharing) => {
  const people = sharingPeople[sharing];
  if (!room || !people || people > Number(room.capacity)) return false;
  if (room.partialOccupancies?.some((partial) => partial.sharing === sharing && partial.occupants < people)) return true;
  return Number(room.emptyRooms ?? room.availableRooms) > 0;
};

const roomTypeAvailability = (roomTypes, physicalRooms) => roomTypes.map((roomType) => {
  const unassignedRooms = physicalRooms.filter((room) => !room.sharingType && !room.manualBlocked);
  const assignedRooms = physicalRooms.filter((room) =>
    (room.roomTypeId || room.sharingType) === roomType.sharingType);
  const assignedBeds = assignedRooms.reduce((total, room) => {
    const activeBookings = (room.bookings || []).filter((booking) => booking.status === "active");
    const occupiedBeds = new Set(activeBookings.map((booking) => Number(booking.bedNumber)));
    const blockedBeds = (room.blockedBeds || []).filter((bed) => !occupiedBeds.has(Number(bed))).length;
    return total + (room.manualBlocked
      ? 0
      : Math.max(0, Number(room.capacity) - activeBookings.length - blockedBeds));
  }, 0);
  return {
    ...roomType,
    availableBeds: roomType.availableBeds ?? assignedBeds + unassignedRooms.length * Number(roomType.capacity),
  };
});

function dayLabel(date) {
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return "Today";
  today.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Yesterday";
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function ChatImage({ propertyId, messageId, attachment }) {
  const imageFrame = useRef(null);
  const [imageUrl, setImageUrl] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl = "";
    let observer;
    const fetchImage = () => {
      getMessageImage(propertyId, messageId, attachment.index)
        .then((image) => {
          objectUrl = URL.createObjectURL(image);
          if (active) setImageUrl(objectUrl);
          else URL.revokeObjectURL(objectUrl);
        })
        .catch(() => {
          if (active) setFailed(true);
        });
    };
    const frame = imageFrame.current;
    if (!frame || !("IntersectionObserver" in window)) fetchImage();
    else {
      observer = new IntersectionObserver(([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        fetchImage();
      });
      observer.observe(frame);
    }
    return () => {
      active = false;
      observer?.disconnect();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [propertyId, messageId, attachment.index]);

  return <div className="lr-chat-attachment-frame" ref={imageFrame}>
    {failed
      ? <span className="lr-chat-image-unavailable">Image unavailable</span>
      : imageUrl
        ? <a className="lr-chat-image-link" href={imageUrl} target="_blank" rel="noreferrer">
          <img className="lr-chat-image" src={imageUrl} alt="Image shared in chat" />
        </a>
        : <span className="lr-chat-image-loading" role="status">Image shared</span>}
  </div>;
}

function Conversation({ user, propertyId, participant, bookPg, showDetails }) {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [offerError, setOfferError] = useState("");
  const [chatError, setChatError] = useState("");
  const [conversations, setConversations] = useState([]);
  const [expanded, setExpanded] = useState(() => window.innerWidth >= 900 || showDetails || bookPg);
  const [newBelow, setNewBelow] = useState(false);
  const scrollPane = useRef(null);
  const atBottom = useRef(true);
  const cursor = useRef();
  const compose = useRef(null);
  const imagePicker = useRef(null);
  const [retry, setRetry] = useState(0);
  const [deal, setDeal] = useState(null);
  const [confirmedContact, setConfirmedContact] = useState(null);
  const [donation, setDonation] = useState(null);
  const [donationUpi, setDonationUpi] = useState(null);
  const [donationMethods, setDonationMethods] = useState({ upiConfigured: false, cashfreeConfigured: false });
  const [donationTab, setDonationTab] = useState("upi");
  const [cashfreeAmount, setCashfreeAmount] = useState("500");
  const [donationLoading, setDonationLoading] = useState(false);
  const [donationStatusLoading, setDonationStatusLoading] = useState(false);
  const [confirmedContactLoading, setConfirmedContactLoading] = useState(false);
  const [text, setText] = useState("");
  const [imageFiles, setImageFiles] = useState([]);
  const [imagePreviews, setImagePreviews] = useState([]);
  const [sending, setSending] = useState(false);
  const [offerAmount, setOfferAmount] = useState("");
  const [sharingType, setSharingType] = useState("");
  const [roomCapacity, setRoomCapacity] = useState("");
  const [moveInDate, setMoveInDate] = useState("");
  const [offerNote, setOfferNote] = useState("");
  const [creatingOffer, setCreatingOffer] = useState(false);
  const [dealAction, setDealAction] = useState("");

  useEffect(() => {
    const previews = imageFiles.map((file) => URL.createObjectURL(file));
    setImagePreviews(previews);
    return () => previews.forEach((url) => URL.revokeObjectURL(url));
  }, [imageFiles]);

  const isOwner = data?.property.owner === user.id;
  const isPgProperty = data?.property.propertyType === "PG" || Boolean(
    data?.property.roomTypes?.length
    || data?.property.roomCapacities?.length
    || data?.property.roomOptions?.length
  );
  const hasPgOfferOptions = Boolean(
    data?.property.roomTypes?.length
    || data?.property.roomCapacities?.length
    || data?.property.roomOptions?.length
  );
  const isDealConfirmed = deal?.status === "confirmed";
  const canCreateOffer = !isOwner && (!deal || ["rejected", "cancelled"].includes(deal.status));
  const dealStatus = isDealConfirmed
    ? "Deal confirmed"
    : deal?.status === "accepted"
      ? isOwner ? "Offer accepted" : "Offer accepted — your confirmation is needed"
      : deal?.status === "rejected"
        ? "Offer declined"
        : deal?.status === "cancelled"
          ? "Booking cancelled"
        : deal?.status === "pending"
          ? isOwner ? "Offer needs your review" : "Offer sent — waiting for the owner"
          : "No offer yet";

  useEffect(() => {
    if (!isDealConfirmed || !deal?._id) {
      setDonation(null);
      setDonationUpi(null);
      setDonationStatusLoading(false);
      return undefined;
    }

    let active = true;
    setDonationStatusLoading(true);
    getDonationStatus(deal._id)
      .then((result) => {
        if (!active) return;
        setDonation(result.donation || null);
        setDonationUpi(result.upi || null);
        setDonationMethods({
          upiConfigured: Boolean(result.upiConfigured),
          cashfreeConfigured: Boolean(result.cashfreeConfigured),
        });
        if (result.donation?.paymentMethod === "cashfree" && result.donation?.status === "pending") {
          setDonationTab("cashfree");
        } else if (result.donation?.paymentMethod === "upi" || result.upiConfigured) {
          setDonationTab("upi");
        } else if (result.cashfreeConfigured) {
          setDonationTab("cashfree");
        }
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
  }, [deal?._id, isDealConfirmed]);

  useEffect(() => {
    if (!isDealConfirmed) {
      setConfirmedContact(null);
      setConfirmedContactLoading(false);
      return undefined;
    }

    let active = true;
    setConfirmedContact(null);
    setConfirmedContactLoading(true);
    getConfirmedDealContact(propertyId, participant || undefined)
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
  }, [isDealConfirmed, propertyId, participant]);

  useEffect(() => {
    let active = true;
    setChatError("");
    getMessages(propertyId, participant).then(async (result) => {
      const needsPropertyFallback = !result.property.propertyType ||
        (result.property.propertyType === "PG" && (
          !result.property.roomTypes?.length
          || result.property.roomTypes.some((roomType) =>
            roomType.availableBeds === undefined
            || roomType.availableBeds === null
            || !Number.isFinite(Number(roomType.availableBeds)))
        ));
      if (needsPropertyFallback) {
        try {
          const { property: listing } = await getProperty(propertyId);
          const roomTypes = result.property.roomTypes?.length ? result.property.roomTypes : listing.roomTypes;
          let fallbackRoomTypes = roomTypes?.map((roomType) => {
            const listingType = listing.roomTypes?.find((option) => option.sharingType === roomType.sharingType);
            return {
              ...listingType,
              ...roomType,
              availableBeds: roomType.availableBeds ?? listingType?.availableBeds,
            };
          });
          if (fallbackRoomTypes?.length && listing.physicalRooms?.length) {
            fallbackRoomTypes = roomTypeAvailability(fallbackRoomTypes, listing.physicalRooms);
          }
          result.property = {
            ...result.property,
            propertyType: listing.propertyType,
            roomTypes: fallbackRoomTypes,
            roomCapacities: result.property.roomCapacities?.length ? result.property.roomCapacities : listing.roomCapacities,
            sharingRates: result.property.sharingRates?.length ? result.property.sharingRates : listing.sharingRates,
            roomOptions: result.property.roomOptions?.length ? result.property.roomOptions : listing.roomOptions,
            pgInventoryMode: result.property.pgInventoryMode || listing.pgInventoryMode,
            pgAvailability: result.property.pgAvailability || listing.pgAvailability,
          };
        } catch (error) {
          if (active) toast.error(error.response?.data?.message || "Could not load property rental options.");
        }
      }
      if (!active) return;
      const owner = result.property.owner === user.id;
      cursor.current = latestChange(result.messages);
      setData(result);
      if (owner) {
        const { conversations: all } = await getConversations();
        if (!active) return;
        const relevant = all.filter((thread) => thread.propertyId === propertyId);
        setConversations(relevant);
        if (!participant && relevant.length) {
          navigate(chatPath(propertyId, relevant[0].participant._id), { replace: true });
        }
      }
    }).catch((error) => {
      if (!active) return;
      setChatError(error.response?.data?.message ||
        (error.response
          ? `Could not open this conversation (server returned ${error.response.status}).`
          : "Could not connect to the server. Check your connection and try again."));
    });
    return () => { active = false; };
  }, [propertyId, participant, user.id, navigate, retry]);

  useEffect(() => {
    if (!isPgProperty) return;
    if (data.property.roomTypes?.length) {
      const availableTypes = data.property.roomTypes.filter((option) => option.availableBeds > 0);
      const nextSharing = availableTypes.some((option) => option.sharingType === sharingType)
        ? sharingType
        : availableTypes[0]?.sharingType || "";
      const roomType = availableTypes.find((option) => option.sharingType === nextSharing);
      if (sharingType !== nextSharing) setSharingType(nextSharing);
      if (roomCapacity !== String(roomType?.capacity || "")) setRoomCapacity(String(roomType?.capacity || ""));
      if (roomType && (!offerAmount || sharingType !== nextSharing)) setOfferAmount(String(roomType.rent));
      return;
    }
    if (data.property.roomCapacities?.length) {
      const rates = data.property.sharingRates || [];
      const availableRates = rates.filter((option) =>
        data.property.roomCapacities.some((room) => canJoinSharingOption(room, option.sharing)));
      const nextSharing = availableRates.some((option) => option.sharing === sharingType)
        ? sharingType
        : availableRates[0]?.sharing || "";
      const sharingRate = rates.find((option) => option.sharing === nextSharing);
      const possibleRooms = (data.property.roomCapacities || []).filter((room) =>
        canJoinSharingOption(room, nextSharing));
      const nextCapacity = possibleRooms.some((room) => String(room.capacity) === roomCapacity)
        ? roomCapacity
        : String(possibleRooms[0]?.capacity || "");
      if (sharingType !== nextSharing) setSharingType(nextSharing);
      if (roomCapacity !== nextCapacity) setRoomCapacity(nextCapacity);
      if (sharingRate && nextCapacity && (!offerAmount || sharingType !== nextSharing || roomCapacity !== nextCapacity)) {
        setOfferAmount(String(sharingRate.rent));
      }
      return;
    }

    const legacyOptions = data.property.roomOptions?.filter((option) => option.availableRooms > 0) || [];
    if (!legacyOptions.some((option) => option.sharing === sharingType)) {
      const nextOption = legacyOptions[0];
      setSharingType(nextOption?.sharing || "");
      if (nextOption) setOfferAmount(String(nextOption.rent));
    }
  }, [data?.property, isPgProperty, sharingType, roomCapacity, offerAmount]);

  const refreshDeal = useCallback(async () => {
    try {
      const result = await getDeal(propertyId, participant || undefined);
      setOfferError("");
      setDeal((previous) => previous?.updatedAt > result.deal?.updatedAt ? previous : result.deal);
    } catch {
      setOfferError("Could not refresh offer details.");
    }
  }, [propertyId, participant]);

  useEffect(() => { refreshDeal(); }, [refreshDeal]);

  useEffect(() => {
    if (!data || data.property.propertyType !== "PG" || !["confirmed", "cancelled"].includes(deal?.status)) return undefined;
    let active = true;
    getProperty(propertyId)
      .then(({ property }) => {
        if (!active) return;
        setData((current) => current && ({
          ...current,
          property: {
            ...current.property,
            roomTypes: property.roomTypes,
            pgAvailability: property.pgAvailability,
          },
        }));
      })
      .catch(() => {
        if (active) toast.error("Could not refresh PG room availability.");
      });
    return () => { active = false; };
  }, [data?.property.propertyType, deal?.status, propertyId]);

  const otherId = isOwner ? participant : data?.property.owner;
  const latest = data?.messages.at(-1);
  const messageCount = data?.messages.length || 0;
  const lastId = latest?._id;
  const sentByMe = latest?.sender === user.id;
  // A simultaneous incoming message can sort just before our own last reply.
  useSeenMessages(scrollPane, propertyId, otherId, messageCount, expanded);

  const refresh = useCallback(async (type) => {
    if (!otherId || type === "read") return;
    if (!["sent", "message_received", "receipt"].includes(type)) refreshDeal();
    if (!["ready", "resume", "poll", "sent", "message_received", "receipt"].includes(type)) return;
    try {
      const result = await getMessages(propertyId, otherId, cursor.current);
      cursor.current = latestChange(result.messages, cursor.current);
      if (result.messages.length) setData((previous) => ({
        ...previous, messages: mergeMessages(previous.messages, result.messages),
      }));
      setChatError("");
    } catch {
      setChatError("Connection interrupted. Retrying…");
    }
  }, [propertyId, otherId, refreshDeal]);
  useLiveRefresh(refresh, 3000);

  const jumpToLatest = () => {
    const pane = scrollPane.current;
    if (pane) pane.scrollTop = pane.scrollHeight;
    atBottom.current = true;
    setNewBelow(false);
  };
  useLayoutEffect(() => {
    if (!lastId) return;
    if (atBottom.current || sentByMe) jumpToLatest();
    else setNewBelow(true);
  }, [lastId, sentByMe, messageCount]);

  const handleSelectImages = (event) => {
    const selected = Array.from(event.currentTarget.files || []);
    event.currentTarget.value = "";
    if (!selected.length) return;
    const valid = selected.filter((file) => (
      ["image/jpeg", "image/png", "image/webp"].includes(file.type)
      && file.size > 0
      && file.size <= 3 * 1024 * 1024
    ));
    if (valid.length !== selected.length) {
      toast.error("Choose JPEG, PNG, or WebP images no larger than 3 MB each.");
    }
    const remaining = Math.max(0, 4 - imageFiles.length);
    if (valid.length > remaining) toast.error("You can attach up to four images per message.");
    if (remaining) setImageFiles((current) => [...current, ...valid.slice(0, remaining)]);
  };

  const handleSendMessage = async (event) => {
    event.preventDefault();
    if ((!text.trim() && !imageFiles.length) || sending || !otherId) return;
    setSending(true);
    const draft = text.trim();
    const draftImages = imageFiles;
    let payload;
    if (draftImages.length) {
      payload = new FormData();
      payload.append("text", draft);
      payload.append("recipient", otherId);
      draftImages.forEach((file) => payload.append("images", file));
    }
    setText("");
    setImageFiles([]);
    compose.current?.focus();
    try {
      const result = await sendMessage(propertyId, draftImages.length
        ? payload
        : { text: draft, recipient: otherId });
      setData((current) => ({ ...current, messages: mergeMessages(current.messages, [result.message]) }));
      if (result.notificationWarning) toast.error(result.notificationWarning);
    } catch (error) {
      setText((current) => current ? draft + "\n" + current : draft);
      setImageFiles((current) => current.length ? current : draftImages);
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
      if (result.notificationWarning) toast(result.notificationWarning, { icon: "⚠️" });
      toast.success(result.message);
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not confirm deal");
    } finally {
      setDealAction("");
    }
  };

  const handleDonation = async (rawAmount) => {
    const amount = Number(rawAmount);
    if (!Number.isInteger(amount) || amount < 1 || amount > 100000) {
      return toast.error("Enter a whole rupee amount between ₹1 and ₹1,00,000.");
    }
    try {
      setDonationLoading(true);
      const order = await createDonationOrder(deal._id, amount);
      setDonation(order.donation || null);
      if (order.donation?.status === "paid") {
        window.dispatchEvent(new Event("letsrento:notifications-updated"));
        return toast.success("Your optional donation was received.");
      }
      if (!order.paymentSessionId) return toast.error("This checkout expired. Please select a donation amount again.");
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

  const handleCancelBooking = async () => {
    if (!window.confirm("Cancel this confirmed PG booking and release the assigned bed?")) return;
    try {
      setDealAction("cancel");
      const result = await cancelPgBooking(propertyId);
      setDeal(result.deal);
      toast.success(result.message);
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not cancel this PG booking.");
    } finally {
      setDealAction("");
    }
  };

  const handleCreateOffer = async (event) => {
    event.preventDefault();
    if (!offerAmount) return toast.error("Enter an offer amount.");
    try {
      setCreatingOffer(true);
      const result = await createOffer(propertyId, {
        offerAmount,
        moveInDate,
        offerNote,
        sharingType: isPgProperty ? sharingType : undefined,
        roomTypeId: data.property.roomTypes?.length ? sharingType : undefined,
        roomCapacity: data.property.roomCapacities?.length ? Number(roomCapacity) : undefined,
      });
      setDeal(result.deal);
      if (result.notificationWarning) toast.error(result.notificationWarning);
      toast.success(result.message);
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not create offer");
    } finally {
      setCreatingOffer(false);
    }
  };

  if (!data) return <main className="lr-space">
    <div className="lr-inbox">
      {chatError ? <div role="alert">{chatError}  <button className="lr-action" onClick={() => setRetry((value) => value + 1)}>Retry</button></div>
        : <SkeletonRows count={5} />}
    </div>
  </main>;

  const person = data.participant || conversations.find((item) => item.participant._id === participant)?.participant;
  const quickReplies = isOwner ? ["When would you like to visit?", "What’s your preferred move-in date?"]
    : ["Is this still available?", "Can I schedule a visit?", "Is the rent negotiable?"];

  return <main className="lr-space lr-chat">
    <div className="lr-chat-frame">
      <header className="lr-chat-head">
        <Link className="lr-round" to="/messages" aria-label="Back to messages"><i className="bi bi-arrow-left" /></Link>
        <Avatar person={person} />
        <div className="lr-copy">
          <h1>{person ? nameOf(person) : isOwner ? "Tenant conversation" : "Property owner"} {person?.isPhoneVerified && <VerifiedBadge />}</h1>
          <span>{data.property.title}</span>
        </div>
        {isOwner && conversations.length > 1 &&
          <select className="lr-select" aria-label="Switch tenant" value={participant} onChange={(event) => navigate(chatPath(propertyId, event.target.value))}>
            {!conversations.some((item) => item.participant._id === participant) && <option value={participant}>Select tenant</option>}
            {conversations.map((item) => <option key={item.participant._id} value={item.participant._id}>{nameOf(item.participant)}</option>)}
          </select>}
        <button className="lr-action lr-details-btn" aria-controls="lr-offer" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <i className="bi bi-file-earmark-text" />{expanded ? "Close" : isDealConfirmed ? "Deal" : "Offer"}
        </button>
      </header>
      <div className={"lr-thread-layout" + (expanded ? " with-details" : "")}>
        <section className="lr-thread">
          <button className="lr-status" aria-expanded={expanded} aria-controls="lr-offer" onClick={() => setExpanded(!expanded)}>
            <i className={isDealConfirmed ? "bi bi-check-circle-fill" : "bi bi-house-door"} />
            <span>{deal ? dealStatus : isOwner ? "Rental details" : "Make a rental offer"}</span>
            {deal?.offerAmount > 0 && <strong>{rent(deal.offerAmount)}/mo</strong>}
            <i className={expanded ? "bi bi-chevron-up" : "bi bi-chevron-down"} />
          </button>
          {chatError && <small role="alert" className="p-2">{chatError}</small>}
          <div className="lr-log" ref={scrollPane} role="log" aria-label="Messages" onScroll={(event) => {
            const pane = event.currentTarget;
            atBottom.current = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 70;
            if (atBottom.current) setNewBelow(false);
          }}>
            {!data.messages.length && <div className="lr-empty">
              <i className="bi bi-chat-heart" />
              <h2>{otherId ? "Start the conversation" : "No enquiries yet"}</h2>
              <p>{otherId ? "Discuss the rent, a visit or your move-in date." : "You can reply once a tenant contacts you."}</p>
              {otherId && <div className="lr-replies">{quickReplies.map((suggestion) =>
                <button key={suggestion} onClick={() => { setText(suggestion); compose.current?.focus(); }}>{suggestion}</button>)}</div>}
            </div>}
            {data.messages.map((message, index) => {
              const mine = (message.sender?._id || message.sender) === user.id;
              const date = new Date(message.createdAt);
              const prev = data.messages[index - 1];
              const newDay = !prev || date.toDateString() !== new Date(prev.createdAt).toDateString();
              return <div key={message._id} className={"lr-message" + (mine ? " mine" : "")}>
                {newDay && <div className="lr-day">{dayLabel(date)}</div>}
                <div className="lr-bubble" data-unseen-id={!mine && !message.seenAt ? message._id : undefined}>
                {message.text && <span>{message.text}</span>}
                {message.attachments?.map((attachment) => <ChatImage
                  key={`${message._id}:${attachment.index}`}
                  propertyId={propertyId}
                  messageId={message._id}
                  attachment={attachment}
                />)}
                  <time dateTime={message.createdAt}>{date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}{mine && <MessageReceipt message={message} />}</time>
                </div>
              </div>;
            })}
          </div>
          {newBelow && <button onClick={jumpToLatest} className="lr-latest">New messages <i className="bi bi-arrow-down" /></button>}
          <form className="lr-compose" onSubmit={handleSendMessage}>
            {imagePreviews.length > 0 && <div className="lr-compose-attachments" aria-label="Selected images">
              {imagePreviews.map((preview, index) => <div className="lr-compose-image" key={`${imageFiles[index]?.name}:${index}`}>
                <img src={preview} alt={`Image attachment ${index + 1}`} />
                <button type="button" aria-label={`Remove image ${index + 1}`} onClick={() => setImageFiles((current) => current.filter((_, fileIndex) => fileIndex !== index))}>
                  <i className="bi bi-x" />
                </button>
              </div>)}
            </div>}
            <div className="lr-compose-row">
              <input ref={imagePicker} className="lr-image-picker" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={handleSelectImages} />
              <button type="button" className="lr-attach" aria-label="Attach images" title="Attach images" disabled={!otherId || sending || imageFiles.length >= 4} onClick={() => imagePicker.current?.click()}>
                <i className="bi bi-image" />
              </button>
              <textarea ref={compose} rows={1} aria-label="Message" placeholder="Write a message…" maxLength={1000} disabled={!otherId}
                value={text} onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && !window.matchMedia("(pointer: coarse)").matches) {
                    event.preventDefault();
                    event.currentTarget.form.requestSubmit();
                  }
                }} />
              <button type="submit" disabled={(!text.trim() && !imageFiles.length) || sending || !otherId} aria-label="Send message">
                <i className={sending ? "spinner-border spinner-border-sm" : "bi bi-send-fill"} />
              </button>
            </div>
          </form>
        </section>
        <aside id="lr-offer" className="lr-offer" hidden={!expanded}>
          <div className="lr-offer-header">
            {data.property.image && <img alt="" src={data.property.image} />}
            <div className="lr-copy">
              <strong>{data.property.title}</strong>
              {!isOwner && <Link to={"/properties/" + propertyId}>View listing <i className="bi bi-arrow-up-right" /></Link>}
            </div>
            <button className="lr-round" aria-label="Close rental details" onClick={() => setExpanded(false)}><i className="bi bi-x-lg" /></button>
          </div>
          <section>
            {offerError && <p role="alert">{offerError} <button type="button" className="text-decoration-underline" onClick={refreshDeal}>Retry</button></p>}
            <h2>{dealStatus}</h2>
            {deal?.offerAmount > 0 && <strong>{rent(deal.offerAmount)} / month</strong>}
            {deal?.sharingType && <p className="small mb-1">
              Room option · {sharingLabel[deal.sharingType]} sharing
              {deal.roomCapacity ? ` · ${deal.inventoryMode === "shared_slot"
                ? `${deal.roomCapacity}-person room`
                : `${deal.roomsRequested || 1} ${deal.roomCapacity}-person room(s)`}` : ""}
            </p>}
            {deal?.securityDeposit > 0 && <p className="small mb-1">Security deposit · ₹{Number(deal.securityDeposit).toLocaleString("en-IN")}</p>}
            {deal?.roomNumber && <p className="small mb-1">Assigned room · {deal.roomNumber}, bed {deal.bedNumber}</p>}
            {deal?.moveInDate && <p className="small mb-1">Move-in · {moveDate(deal.moveInDate)}</p>}
            {!isDealConfirmed && <p className="small mt-2">Contact numbers unlock when both sides confirm the deal.</p>}
            {isDealConfirmed && isPgProperty && data.property.pgAvailability && (
              <div className="mt-3 p-3 bg-white rounded-3 border" aria-live="polite">
                <h3 className="h6 fw-bold mb-2">PG availability after confirmation</h3>
                <div className="row g-2 small">
                  <div className="col-6"><span className="d-block text-secondary">Rooms available</span><strong>{data.property.pgAvailability.availableRooms}</strong></div>
                  <div className="col-6"><span className="d-block text-secondary">Vacant rooms</span><strong>{data.property.pgAvailability.vacantRooms}</strong></div>
                  <div className="col-6"><span className="d-block text-secondary">Available beds</span><strong>{data.property.pgAvailability.availableBeds}</strong></div>
                  <div className="col-6"><span className="d-block text-secondary">Total rooms</span><strong>{data.property.pgAvailability.totalRooms}</strong></div>
                </div>
              </div>
            )}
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
              <div className="mt-3 p-3 rounded-3 border upi-donation-card">
                <h3 className="h6 fw-bold mb-1"><i className="bi bi-heart text-danger me-1" />Optional donation to LetsRento</h3>
                <p className="small text-secondary mb-2">A voluntary contribution only; no payment is required to confirm the rental.</p>
                {donationStatusLoading ? (
                  <SkeletonRows count={1} />
                ) : donation?.status === "paid" ? (
                  <p className="text-success fw-semibold mb-0">
                    Thank you. Your ₹{Number(donation.amount).toLocaleString("en-IN")} donation
                    {donation.utr ? ` (UTR ${donation.utr})` : ""} was received.
                  </p>
                ) : donation?.status === "pending_verification" ? (
                  <UpiDonationBox
                    dealId={deal._id}
                    donation={donation}
                    initialUpi={donationUpi}
                    upiConfigured={donationMethods.upiConfigured}
                    onUpdate={(nextDonation, nextUpi) => {
                      setDonation(nextDonation);
                      setDonationUpi(nextUpi);
                    }}
                  />
                ) : (
                  <>
                    <div className="upi-method-tabs mb-3" role="tablist" aria-label="Choose payment method">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={donationTab === "upi"}
                        className={donationTab === "upi" ? "active" : ""}
                        onClick={() => setDonationTab("upi")}
                      >
                        <i className="bi bi-qr-code me-1" /> Direct UPI (0% fee)
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={donationTab === "cashfree"}
                        className={donationTab === "cashfree" ? "active" : ""}
                        onClick={() => setDonationTab("cashfree")}
                      >
                        <i className="bi bi-credit-card me-1" /> Cashfree
                      </button>
                    </div>

                    {donationTab === "upi" ? (
                      <UpiDonationBox
                        dealId={deal._id}
                        donation={donation}
                        initialUpi={donationUpi}
                        upiConfigured={donationMethods.upiConfigured}
                        onUpdate={(nextDonation, nextUpi) => {
                          setDonation(nextDonation);
                          setDonationUpi(nextUpi);
                        }}
                      />
                    ) : donation?.paymentMethod === "cashfree" && donation?.status === "pending" ? (
                      <div className="d-flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={donationLoading || donationStatusLoading}
                          onClick={() => handleDonation(donation.amount)}
                        >
                          <BusyLabel busy={donationLoading} label="Starting checkout…">
                            Continue ₹{Number(donation.amount).toLocaleString("en-IN")} donation
                          </BusyLabel>
                        </button>
                      </div>
                    ) : (
                      <div>
                        <div className="d-flex flex-wrap gap-2 mb-2">
                          {[500, 1000, 1500, 2000].map((amount) => (
                            <button
                              key={amount}
                              type="button"
                              className={`btn btn-sm ${Number(cashfreeAmount) === amount ? "btn-primary" : "btn-outline-primary"}`}
                              disabled={donationLoading || donationStatusLoading}
                              onClick={() => setCashfreeAmount(String(amount))}
                            >
                              ₹{amount.toLocaleString("en-IN")}
                            </button>
                          ))}
                        </div>
                        <form
                          className="d-flex gap-2"
                          style={{ maxWidth: 320 }}
                          onSubmit={(event) => {
                            event.preventDefault();
                            handleDonation(cashfreeAmount);
                          }}
                        >
                          <input
                            type="number"
                            min={1}
                            max={100000}
                            step="1"
                            inputMode="numeric"
                            className="form-control form-control-sm"
                            aria-label="Custom donation amount in rupees"
                            placeholder="Enter amount (₹)"
                            value={cashfreeAmount}
                            onChange={(event) => setCashfreeAmount(event.target.value)}
                          />
                          <button
                            type="submit"
                            className="btn btn-primary btn-sm text-nowrap"
                            disabled={donationLoading || donationStatusLoading}
                          >
                            <BusyLabel busy={donationLoading} label="Starting checkout…">
                              Donate {Number(cashfreeAmount) > 0 ? `₹${Number(cashfreeAmount).toLocaleString("en-IN")}` : ""}
                            </BusyLabel>
                          </button>
                        </form>
                        {donation?.paymentMethod === "cashfree" && donation?.status === "failed" && (
                          <span className="small text-secondary d-block mt-1">The previous checkout did not complete. You can try again.</span>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {canCreateOffer && isPgProperty && !hasPgOfferOptions && (
              <p className="alert alert-info mt-3" role="status">
                PG sharing options have not been configured for this listing yet. The owner needs to update the room inventory before booking offers can be sent.
              </p>
            )}

            {canCreateOffer && (!isPgProperty || hasPgOfferOptions) && (
              <form className="row g-2 mt-2" onSubmit={handleCreateOffer}>
                {isPgProperty && data.property.roomTypes?.length > 0 ? <>
                  <div className="col-12">
                    <label className="form-label small fw-semibold" htmlFor="offer-sharing">Select sharing type</label>
                    <select id="offer-sharing" className="form-select" value={sharingType} onChange={(event) => {
                      const selected = data.property.roomTypes.find((option) => option.sharingType === event.target.value);
                      setSharingType(event.target.value);
                      setRoomCapacity(String(selected?.capacity || ""));
                      if (selected) setOfferAmount(String(selected.rent));
                    }} required>
                      <option value="">Choose sharing type</option>
                      {data.property.roomTypes.map((option) => <option key={option.sharingType} value={option.sharingType} disabled={!option.availableBeds}>
                        {sharingLabel[option.sharingType]} sharing · ₹{Number(option.rent).toLocaleString("en-IN")}/month · {option.availableBeds} bed(s) · deposit ₹{Number(option.securityDeposit || 0).toLocaleString("en-IN")}
                      </option>)}
                    </select>
                    {sharingType && <small className="text-secondary">One renter is assigned one bed in a {sharingPeople[sharingType]}-person room.</small>}
                  </div>
                </> : isPgProperty && data.property.roomCapacities?.length > 0 ? <>
                  <div className="col-12">
                    <label className="form-label small fw-semibold" htmlFor="offer-sharing">Choose your room sharing</label>
                    <select id="offer-sharing" className="form-select" value={sharingType} onChange={(event) => {
                      const nextSharing = event.target.value;
                      const nextCapacity = data.property.roomCapacities.find((room) =>
                        canJoinSharingOption(room, nextSharing));
                      const rate = data.property.sharingRates.find((option) => option.sharing === nextSharing);
                      setSharingType(nextSharing);
                      setRoomCapacity(String(nextCapacity?.capacity || ""));
                      if (rate && nextCapacity) setOfferAmount(String(rate.rent));
                    }} required>
                      <option value="">Choose sharing option</option>
                      {data.property.sharingRates.map((option) => {
                        const canBook = data.property.roomCapacities.some((room) =>
                          canJoinSharingOption(room, option.sharing));
                        return <option key={option.sharing} value={option.sharing} disabled={!canBook}>
                          {sharingLabel[option.sharing]} sharing · ₹{Number(option.rent).toLocaleString("en-IN")} / person / month
                        </option>;
                      })}
                    </select>
                  </div>
                  <div className="col-12">
                    <label className="form-label small fw-semibold" htmlFor="offer-capacity">Room capacity</label>
                    <select id="offer-capacity" className="form-select" value={roomCapacity} onChange={(event) => {
                      const rate = data.property.sharingRates.find((option) => option.sharing === sharingType);
                      setRoomCapacity(event.target.value);
                      if (rate) setOfferAmount(String(rate.rent));
                    }} required>
                      <option value="">Choose available room capacity</option>
                      {data.property.roomCapacities.map((room) => {
                        const partial = room.partialOccupancies?.find((option) => option.sharing === sharingType);
                        return <option key={room.capacity} value={room.capacity} disabled={!canJoinSharingOption(room, sharingType)}>
                          {room.capacity}-person rooms · {room.availableRooms} not full · {partial ? `${partial.occupants}/${sharingPeople[sharingType]} occupied` : `${room.emptyRooms ?? room.availableRooms} empty`}
                        </option>;
                      })}
                    </select>
                    {roomCapacity && <small className="text-secondary">Each confirmed renter fills one spot. Room availability decreases when all {sharingPeople[sharingType]} sharing spots are filled.</small>}
                  </div>
                </> : isPgProperty && <div className="col-12">
                  <label className="form-label small fw-semibold" htmlFor="offer-sharing">PG room sharing</label>
                  <select id="offer-sharing" className="form-select" value={sharingType} onChange={(event) => {
                    const selected = data.property.roomOptions?.find((option) => option.sharing === event.target.value);
                    setSharingType(event.target.value);
                    if (selected) setOfferAmount(String(selected.rent));
                  }} required>
                    <option value="">Choose sharing option</option>
                    {(data.property.roomOptions || []).map((option) => <option key={option.sharing} value={option.sharing} disabled={option.availableRooms < 1}>
                      {sharingLabel[option.sharing]} sharing · ₹{Number(option.rent).toLocaleString("en-IN")}/mo · {option.availableRooms} available
                    </option>)}
                  </select>
                </div>}
                <div className="col-12">
                  <label className="form-label small fw-semibold" htmlFor="offer-amount">{isPgProperty ? "Monthly rent for this renter (₹)" : "Monthly rent offer (₹)"}</label>
                  <input id="offer-amount" type="number" min="1" className="form-control" value={offerAmount} onChange={(event) => setOfferAmount(event.target.value)} required />
                  <small className="text-secondary">You can propose a different rent; the owner will review your offer.</small>
                </div>
                <div className="col-12">
                  <label className="form-label small fw-semibold" htmlFor="offer-move-in">Preferred move-in date</label>
                  <input id="offer-move-in" type="date" className="form-control" value={moveInDate} onChange={(event) => setMoveInDate(event.target.value)} />
                </div>
                <div className="col-12">
                  <label className="form-label small fw-semibold" htmlFor="offer-note">Note (optional)</label>
                  <input id="offer-note" type="text" maxLength="500" className="form-control" value={offerNote} onChange={(event) => setOfferNote(event.target.value)} placeholder="Add a short note" />
                </div>
                <div className="col-12">
                  <button className="btn btn-primary rounded-3 px-4" disabled={creatingOffer}>
                    <BusyLabel busy={creatingOffer} label="Sending request…">{isPgProperty ? "Request PG booking" : "Send rental offer"}</BusyLabel>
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
                <BusyLabel busy={dealAction === "confirm"} label="Confirming…">{deal.sharingType ? `Confirm ${sharingLabel[deal.sharingType].toLowerCase()} sharing` : "Confirm accepted offer"}</BusyLabel>
              </button>
            )}
            {!isOwner && isDealConfirmed && deal.inventoryMode === "physical_room" && (
              <button className="btn btn-outline-danger mt-3" disabled={Boolean(dealAction)} onClick={handleCancelBooking}>
                <BusyLabel busy={dealAction === "cancel"} label="Cancelling…">Cancel PG booking</BusyLabel>
              </button>
            )}
          </section>

        </aside>
      </div>
    </div>
  </main>;
}

export default Chat;
