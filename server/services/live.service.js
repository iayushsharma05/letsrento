// Only send invalidations. Clients fetch the content through the authenticated API.
const listeners = new Map();

const streamUpdates = (req, res) => {
  const userId = String(req.auth.userId);
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "private, no-cache, no-transform",
    "X-Accel-Buffering": "no",
  });
  const connections = listeners.get(userId) || new Set();
  listeners.set(userId, connections);
  connections.add(res);
  res.write("data: ready\n\n");
  const heartbeat = setInterval(() => res.write(": ping\n\n"), 15000);
  const expires = setTimeout(() => res.end(), Math.max(0, Math.min(240000, req.auth.exp * 1000 - Date.now())));
  res.on("close", () => {
    clearInterval(heartbeat);
    clearTimeout(expires);
    connections.delete(res);
    if (!connections.size) listeners.delete(userId);
  });
};

const publishUpdate = (recipient, type) => {
  listeners.get(String(recipient))?.forEach((res) => {
    if (!res.destroyed) res.write("data: " + type + "\n\n");
  });
};

module.exports = { streamUpdates, publishUpdate };
