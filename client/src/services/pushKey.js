// During a rolling deployment the previous API can save subscriptions but has no key route.
export const loadPushKey = async (api, legacyPublicKey) => {
  let key;
  try {
    const { data } = await api.get("/notifications/push-key");
    key = data?.publicKey;
  } catch (error) {
    if (error.response?.status !== 404) throw error;
    key = legacyPublicKey;
    if (!key) throw new Error("Device alerts need a server update. You can still see notifications here.");
  }

  // Check the key before replacing any working browser subscription.
  const base64 = String(key || "").trim().replace(/-/g, "+").replace(/_/g, "/");
  if (/^[A-Za-z0-9+/]{87}=?$/.test(base64)) {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    if (bytes.length === 65 && bytes[0] === 4) return bytes;
  }
  throw new Error("The server did not provide a valid public key for device alerts.");
};
