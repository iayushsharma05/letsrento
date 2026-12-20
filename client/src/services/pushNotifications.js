import { removePushSubscription, savePushSubscription } from "./propertyApi";

const vapidPublicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY || "";

export const isPushSupported = () => typeof window !== "undefined" && Boolean(
  vapidPublicKey
  && "serviceWorker" in navigator
  && "PushManager" in window
  && "Notification" in window
);

const toApplicationServerKey = (key) => {
  const base64 = key.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
};

const getRegistration = () => navigator.serviceWorker.register("/sw.js");

export const getDevicePushSubscription = async () => {
  if (!isPushSupported()) return null;
  const registration = await getRegistration();
  return registration.pushManager.getSubscription();
};

export const enablePushNotifications = async () => {
  if (!isPushSupported()) throw new Error("Push notifications are not configured for this app or device.");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Allow notifications in your browser settings to receive messages.");
  const registration = await getRegistration();
  const subscription = await registration.pushManager.getSubscription()
    || await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: toApplicationServerKey(vapidPublicKey),
    });
  await savePushSubscription(subscription.toJSON());
  return subscription;
};

export const disablePushNotifications = async () => {
  const subscription = await getDevicePushSubscription();
  if (!subscription) return;
  await removePushSubscription(subscription.endpoint);
  await subscription.unsubscribe();
};
