import api from "./api";
import { removePushSubscription, savePushSubscription } from "./propertyApi";
import { loadPushKey } from "./pushKey";

export const isPushSupported = () => window.isSecureContext &&
  "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

const getRegistration = async () => {
  await navigator.serviceWorker.register("/sw.js");
  return navigator.serviceWorker.ready;
};

export const getDevicePushSubscription = async () => {
  if (!isPushSupported()) return null;
  const registration = await getRegistration();
  return registration.pushManager.getSubscription();
};

const syncDevice = async (userId, enabled) => {
  const registration = await getRegistration();
  let subscription = await registration.pushManager.getSubscription();
  const key = "letsrento:push:" + userId;
  if (!enabled && (Notification.permission !== "granted" || localStorage.getItem(key) === "off" ||
    (!subscription && localStorage.getItem(key) !== "on"))) return null;
  const applicationServerKey = await loadPushKey(api, import.meta.env.VITE_VAPID_PUBLIC_KEY);
  const current = subscription?.options?.applicationServerKey;
  if (subscription && ((current && (current.byteLength !== applicationServerKey.length ||
    new Uint8Array(current).some((byte, i) => byte !== applicationServerKey[i]))) ||
    (subscription.expirationTime && subscription.expirationTime <= Date.now()))) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ||= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
  if (JSON.parse(localStorage.getItem("letsrento_user") || "null")?.id !== userId) return null;
  try {
    const result = await savePushSubscription(subscription.toJSON());
    if (!result?.success) throw new Error("The server did not confirm device registration. Please try again.");
  } catch (error) {
    if (error.response?.status === 404) {
      throw new Error("This server cannot register devices yet. You can still see notifications here.");
    }
    throw error;
  }
  localStorage.setItem(key, "on");
  return subscription;
};

let syncing;
export const restorePushNotifications = (userId) => {
  if (!isPushSupported() || Notification.permission !== "granted") return Promise.resolve(null);
  if (syncing?.userId === userId) return syncing.promise;
  const promise = syncDevice(userId, false).finally(() => {
    if (syncing?.promise === promise) syncing = null;
  });
  syncing = { userId, promise };
  return promise;
};

export const enablePushNotifications = async (userId) => {
  if (!isPushSupported()) throw new Error("Use Chrome over HTTPS to enable alerts.");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Allow LetsRento notifications in Chrome site settings.");
  const subscription = await syncDevice(userId, true);
  if (!subscription) throw new Error("Your account changed. Reopen Notifications and try again.");
  return subscription;
};

export const disablePushNotifications = async (userId, signingOut = false) => {
  if (!signingOut) localStorage.setItem("letsrento:push:" + userId, "off");
  const subscription = await getDevicePushSubscription();
  if (!subscription) return;
  try {
    await removePushSubscription(subscription.endpoint);
  } finally {
    await subscription.unsubscribe();
  }
};

export const testPushSound = async () => {
  const registration = await getRegistration();
  await registration.showNotification("LetsRento", {
    body: "Test alert on this device", icon: "/icon-192.png?v=3", badge: "/badge.png?v=3", silent: false,
    data: { url: "/notifications" },
  });
};
