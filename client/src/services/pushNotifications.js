import api from "./api";
import { removePushSubscription, savePushSubscription } from "./propertyApi";

export const isPushSupported = () => window.isSecureContext &&
  "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

const toApplicationServerKey = (key) => {
  const base64 = key.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")), (char) => char.charCodeAt(0));
};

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
  const { data } = await api.get("/notifications/push-key");
  const applicationServerKey = toApplicationServerKey(data.publicKey);
  const current = subscription?.options?.applicationServerKey;
  if (subscription && ((current && (current.byteLength !== applicationServerKey.length ||
    new Uint8Array(current).some((byte, i) => byte !== applicationServerKey[i]))) ||
    (subscription.expirationTime && subscription.expirationTime <= Date.now()))) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ||= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
  if (JSON.parse(localStorage.getItem("letsrento_user") || "null")?.id !== userId) return null;
  await savePushSubscription(subscription.toJSON());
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
  return syncDevice(userId, true);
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
