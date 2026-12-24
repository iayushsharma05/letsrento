import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import { clearNotifications, getNotifications, markAllNotificationsRead, markNotificationRead } from "../services/propertyApi";
import { disablePushNotifications, enablePushNotifications, restorePushNotifications, testPushSound, isPushSupported } from "../services/pushNotifications";
import { BusyLabel, SkeletonRows } from "../components/LoadingStates";

import { useAuth } from "../context/AuthContext";
import { useLiveRefresh } from "../services/live";

const iconByType = {
  message_received: "bi-chat-dots",
  offer_received: "bi-tag",
  offer_accepted: "bi-check-circle",
  offer_rejected: "bi-x-circle",
  deal_confirmed: "bi-house-check",
  property_updated: "bi-pencil-square",
  property_booked: "bi-house-lock",
  property_relisted: "bi-house-add",
  donation_received: "bi-heart-fill",
  account_security: "bi-shield-lock",
};

const Notifications = () => {
  const { user } = useAuth();
  const [sound, setSound] = useState(() => localStorage.getItem("letsrento:chat-sound") !== "off");
  const navigate = useNavigate();
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState("");
  const [pushStatus, setPushStatus] = useState("checking");
  const [pushSaving, setPushSaving] = useState(false);
  const [openingNotificationId, setOpeningNotificationId] = useState("");

  const loadNotifications = useCallback(async () => {
    try {
      const result = await getNotifications();
      setNotifications(result.notifications || []);
      setError("");
    } catch (requestError) {
      const response = requestError.response;
      setError(response?.data?.message || "Could not load notifications.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadNotifications();
  }, [loadNotifications]);
  useLiveRefresh(loadNotifications, 10000);

  useEffect(() => {
    let active = true;
    if (!isPushSupported()) {
      setPushStatus("unsupported");
      return () => { active = false; };
    }
    restorePushNotifications(user.id)
      .then((subscription) => {
        if (active) setPushStatus(subscription && Notification.permission === "granted" ? "enabled" : "disabled");
      })
      .catch(() => {
        if (active) setPushStatus("unavailable");
      });
    return () => { active = false; };
  }, [user.id]);

  const togglePushNotifications = async () => {
    try {
      setPushSaving(true);
      if (pushStatus === "enabled") {
        await disablePushNotifications(user.id);
        window.dispatchEvent(new CustomEvent("letsrento:push-changed", { detail: false }));
        setPushStatus("disabled");
        toast.success("Push notifications disabled on this device.");
      } else {
        await enablePushNotifications(user.id);
        window.dispatchEvent(new CustomEvent("letsrento:push-changed", { detail: true }));
        setPushStatus("enabled");
        toast.success("Push notifications enabled on this device.");
      }
    } catch (pushError) {
      toast.error(pushError.response?.data?.message || pushError.message || "Could not update push notifications.");
    } finally {
      setPushSaving(false);
    }
  };

  const openNotification = async (notification) => {
    setOpeningNotificationId(notification._id);
    try {
      if (!notification.readAt) {
        await markNotificationRead(notification._id);
        setNotifications((current) => current.map((item) => item._id === notification._id
          ? { ...item, readAt: new Date().toISOString() }
          : item));
        window.dispatchEvent(new Event("letsrento:notifications-updated"));
      }
    } catch {
      toast.error("Could not update notification status.");
    } finally {
      setOpeningNotificationId("");
    }

    if (notification.type === "donation_received") {
      toast.success(notification.text);
    } else if (notification.type === "account_security") {
      navigate("/profile");
    } else if (["property_booked", "property_relisted"].includes(notification.type) && notification.property?._id) {
      navigate(`/properties/${notification.property._id}`);
    } else if (notification.property?._id) {
      navigate("/messages/chat", {
        state: { propertyId: notification.property._id, participant: notification.actor?._id || "" },
      });
    } else {
      toast.error("This listing is no longer available.");
    }
  };

  const handleClearNotifications = async () => {
    if (!window.confirm("Clear all notifications from your account? This cannot be undone.")) return;
    try {
      setClearing(true);
      await clearNotifications();
      setNotifications([]);
      window.dispatchEvent(new Event("letsrento:notifications-updated"));
      toast.success("Notifications cleared.");
    } catch (clearError) {
      toast.error(clearError.response?.data?.message || "Could not clear notifications.");
    } finally {
      setClearing(false);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      setSaving(true);
      await markAllNotificationsRead();
      setNotifications((current) => current.map((item) => ({ ...item, readAt: item.readAt || new Date().toISOString() })));
      window.dispatchEvent(new Event("letsrento:notifications-updated"));
    } catch {
      toast.error("Could not mark notifications as read.");
    } finally {
      setSaving(false);
    }
  };

  const unreadCount = notifications.filter((item) => !item.readAt).length;

  return (
    <main className="dashboard-page notifications-page bg-light-subtle min-vh-100">
      <div className="container py-5" style={{ maxWidth: "850px" }}>
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-4">
          <div>
            <p className="eyebrow">Activity center</p>
            <h1 className="h3 fw-bold mb-0">Notifications</h1>
            <p className="text-secondary mb-0 mt-1">Messages, booking, account security and other updates. Enable push on each device to receive alerts when LetsRento is closed.</p>
          </div>
          <div className="d-flex flex-wrap gap-2">
            {isPushSupported() && (
              <button type="button" className="btn btn-outline-primary" disabled={pushSaving || pushStatus === "checking"} onClick={togglePushNotifications}>
                <i className={`bi ${pushStatus === "enabled" ? "bi-bell-slash" : "bi-bell"} me-1`} />
                <BusyLabel busy={pushSaving || pushStatus === "checking"} label={pushSaving ? "Updating…" : "Checking…"}>
                  {pushStatus === "enabled" ? "Disable on this device" : "Enable on this device"}
                </BusyLabel>
              </button>
            )}
            {unreadCount > 0 && (
              <button type="button" className="btn btn-outline-primary" disabled={saving} onClick={handleMarkAllRead}>
                <BusyLabel busy={saving} label="Marking as read…">Mark all as read</BusyLabel>
              </button>
            )}
            {notifications.length > 0 && (
              <button type="button" className="btn btn-outline-danger" disabled={clearing} onClick={handleClearNotifications}>
                <BusyLabel busy={clearing} label="Clearing…">Clear notifications</BusyLabel>
              </button>
            )}
          </div>
        </div>
        {pushStatus === "unsupported" && <p className="text-secondary small mb-3">Push notifications are unavailable in this browser or app configuration.</p>}

        <div className="mb-4">
          {pushStatus === "enabled" ? (
            <>
              <button className="btn btn-sm btn-outline-primary" onClick={() => testPushSound().catch(() => toast.error("Could not show a test alert."))}>
                <i className="bi bi-volume-up me-1" />Test device alert
              </button>
              <p className="small text-secondary mt-2">Sound follows your device settings. On Android, allow sound for Chrome or LetsRento notifications.</p>
            </>
          ) : (
            <label className="d-flex gap-2 align-items-center small">
              <input type="checkbox" checked={sound} onChange={(event) => {
                setSound(event.target.checked);
                localStorage.setItem("letsrento:chat-sound", event.target.checked ? "on" : "off");
              }} /> Play a chime for new messages while this tab is active
            </label>
          )}
          {pushStatus === "unavailable" && <p role="alert">Could not restore alerts. Try enabling them again.</p>}
          {window.Notification?.permission === "denied" && <p role="alert">Notifications are blocked. Allow them in Chrome’s site settings, then enable this device.</p>}
        </div>

        {error && (
          <div className="alert alert-warning">{error}</div>
        )}

        {loading ? (
          <SkeletonRows count={5} className="notification-skeleton-list" />
        ) : notifications.length ? (
          <div className="card border-0 shadow-sm rounded-4 overflow-hidden">
            <ul className="list-group list-group-flush">
              {notifications.map((notification) => (
                <li className="list-group-item p-0" key={notification._id}>
                  <button
                    type="button"
                    className={`w-100 border-0 text-start p-3 p-md-4 d-flex gap-3 align-items-start ${notification.readAt ? "bg-white" : "bg-primary-subtle"}`}
                    onClick={() => openNotification(notification)}
                    disabled={openingNotificationId === notification._id}
                    aria-busy={openingNotificationId === notification._id}
                  >
                    <span className="rounded-circle bg-white shadow-sm d-flex align-items-center justify-content-center flex-shrink-0" style={{ width: 44, height: 44 }}>
                      <i className={`bi ${iconByType[notification.type] || "bi-bell"} text-primary fs-5`} />
                    </span>
                    <span className="flex-grow-1">
                      <span className="d-flex justify-content-between gap-2">
                        <strong className="text-dark">{notification.text}</strong>
                        {openingNotificationId === notification._id
                          ? <BusyLabel busy label="Opening…" />
                          : !notification.readAt && <span className="badge text-bg-primary align-self-start">New</span>}
                      </span>
                      <span className="d-block text-secondary small mt-1">
                        {notification.property?.title || "Rental listing"} · {new Date(notification.createdAt).toLocaleString()}
                      </span>
                      {notification.actor && (
                        <span className="d-block text-muted small mt-1">
                          From {notification.actor.firstName} {notification.actor.lastName}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : !error ? (
          <div className="card border-0 shadow-sm rounded-4 p-5 text-center">
            <i className="bi bi-bell fs-1 text-primary mb-3" />
            <h2 className="h5 fw-bold">You are all caught up</h2>
            <p className="text-secondary mb-3">New messages and offer updates will appear here.</p>
            <Link to="/properties" className="btn btn-primary align-self-center">Browse properties</Link>
          </div>
        ) : null}
      </div>
    </main>
  );
};

export default Notifications;
