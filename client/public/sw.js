self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data?.text() || "You have a new LetsRento update." };
  }

  event.waitUntil(self.registration.showNotification(payload.title || "LetsRento", {
    body: payload.body || "You have a new message.",
    icon: "/favicon.svg?v=2",
    badge: "/favicon.svg?v=2",
    data: { url: payload.url || "/notifications" },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const destination = new URL(event.notification.data?.url || "/notifications", self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (windows) => {
    const existing = windows.find((client) => new URL(client.url).origin === self.location.origin);
    if (existing) {
      await existing.focus();
      if (existing.navigate) await existing.navigate(destination);
      return;
    }
    await self.clients.openWindow(destination);
  }));
});
