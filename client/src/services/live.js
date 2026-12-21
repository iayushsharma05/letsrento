import { useEffect } from "react";
import api from "./api";
import toast from "react-hot-toast";
import { restorePushNotifications } from "./pushNotifications";

let connected = false;
const eventName = "letsrento:live";
const notify = (type) => {
  window.dispatchEvent(new CustomEvent(eventName, { detail: type }));
  if (type !== "sent" && type !== "receipt") window.dispatchEvent(new Event("letsrento:notifications-updated"));
};

// One authenticated stream for all screens. No session tokens in URLs.
export function useLiveUpdates(userId) {
  useEffect(() => {
    if (!userId) return;
    let stopped = false;
    let controller;
    let retry;
    let audio;
    let hasPush = false;
    let lastSync = Date.now();
    const sync = () => restorePushNotifications(userId).then((subscription) => {
      hasPush = Boolean(subscription);
    }).catch(() => { hasPush = false; });
    sync();
    const pushChanged = (event) => { hasPush = event.detail; };
    const unlock = () => {
      if (!window.AudioContext) return;
      audio ||= new AudioContext();
      if (audio.state === "suspended") audio.resume().catch(() => {});
    };
    const chime = () => {
      if (hasPush || !document.hasFocus() || audio?.state !== "running" ||
          localStorage.getItem("letsrento:chat-sound") === "off") return;
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      const now = audio.currentTime;
      tone.frequency.setValueAtTime(660, now);
      tone.frequency.setValueAtTime(880, now + 0.09);
      gain.gain.setValueAtTime(0.07, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
      tone.connect(gain).connect(audio.destination);
      tone.start();
      tone.stop(now + 0.33);
    };
    const receivePush = ({ data }) => {
      if (!connected && data?.event === "letsrento:push") notify(data.type);
    };
    const connect = async () => {
      if (stopped || document.hidden || controller) return;
      controller = new AbortController();
      let timeout;
      const watchdog = () => {
        clearTimeout(timeout);
        timeout = setTimeout(() => controller?.abort(), 35000);
      };
      try {
        watchdog();
        const { data } = await api.get("/notifications/events", {
          adapter: "fetch", responseType: "stream", signal: controller.signal,
          headers: { Accept: "text/event-stream" },
        });
        const reader = data.getReader();
        const decoder = new TextDecoder();
        let pending = "";
        while (!stopped) {
          const { value, done } = await reader.read();
          if (done || stopped) break;
          watchdog();
          const lines = (pending + decoder.decode(value, { stream: true })).split("\n");
          pending = lines.pop();
          for (const line of lines) {
            if (!line.startsWith("data: ")) continue;
            const type = line.slice(6).trim();
            if (type === "ready") connected = true;
            if (type === "message_received") {
              chime();
              if (!hasPush && document.hasFocus() && !window.location.pathname.startsWith("/messages")) {
                toast("You have a new message in My chats.", { id: "new-message", icon: "💬" });
              }
            }
            notify(type);
          }
        }
      } catch {
        // Short polling covers network outages and proxies that buffer streams.
      } finally {
        clearTimeout(timeout);
        controller = null;
        if (!stopped) {
          connected = false;
          retry = setTimeout(connect, 3000);
        }
      }
    };
    const resume = () => {
      clearTimeout(retry);
      if (document.hidden) {
        controller?.abort();
        return;
      }
      if (Date.now() - lastSync > 300000) {
        lastSync = Date.now();
        sync();
      }
      notify("resume");
      connect();
    };
    connect();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    window.addEventListener("letsrento:push-changed", pushChanged);
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    navigator.serviceWorker?.addEventListener("message", receivePush);
    return () => {
      stopped = true;
      connected = false;
      controller?.abort();
      clearTimeout(retry);
      audio?.close();
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
      window.removeEventListener("letsrento:push-changed", pushChanged);
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      navigator.serviceWorker?.removeEventListener("message", receivePush);
    };
  }, [userId]);
}

export function useLiveRefresh(refresh, fallbackMs = 4000) {
  useEffect(() => {
    let last = Date.now();
    const update = (event) => {
      if (document.hidden) return;
      last = Date.now();
      refresh(event.detail);
    };
    const timer = setInterval(() => {
      if (!connected || Date.now() - last >= 25000) update({ detail: "poll" });
    }, fallbackMs);
    window.addEventListener(eventName, update);
    return () => {
      clearInterval(timer);
      window.removeEventListener(eventName, update);
    };
  }, [refresh, fallbackMs]);
}
