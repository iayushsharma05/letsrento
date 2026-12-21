self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let payload;
  try {
    payload = event.data?.json() || {};
  } catch {
    payload = { body: event.data?.text() };
  }
  event.waitUntil(Promise.all([
    // A push arriving on the device confirms delivery, even with all tabs closed.
    // If the session has expired the signed-in app will acknowledge it on reconnect.
    payload.type === "message_received" && payload.messageId && fetch("/api/messages/delivered", {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messageIds: [payload.messageId] }),
    }).catch(() => {}),
    self.registration.showNotification(payload.title || "LetsRento", {
      body: payload.body || "You have a new update.",
      icon: "/icon-192.png?v=3",
      badge: "/badge.png?v=3",
      silent: false,
      data: { url: payload.url || "/notifications" },
    }),
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      windows.forEach((client) => client.postMessage({ event: "letsrento:push", type: payload.type }));
    }),
  ]));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/notifications", self.location.origin);
  const destination = url.origin === self.location.origin ? url.href : self.location.origin + "/notifications";
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (windows) => {
    const existing = windows.find((client) => new URL(client.url).origin === self.location.origin);
    if (existing?.navigate) {
      const opened = await existing.navigate(destination).catch(() => null);
      if (opened) return opened.focus();
    }
    return self.clients.openWindow(destination);
  }));
});
