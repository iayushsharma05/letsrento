import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { getSavedPropertyIds } from "../services/propertyApi";

const EVENT_NAME = "letsrento:saved-updated";

let cachedUserId = "";
let cachedIds = null;
let inflight = null;

export const emitSavedUpdate = (propertyId, liked) => {
  if (cachedIds instanceof Set) {
    const next = new Set(cachedIds);
    if (liked) next.add(String(propertyId));
    else next.delete(String(propertyId));
    cachedIds = next;
  }
  window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: { propertyId: String(propertyId), liked } }));
};

export function useSavedProperties() {
  const { user } = useAuth();
  const role = user?.role === "admin" ? "admin" : (user?.activeRole || user?.role);
  const isTenant = Boolean(user?.id && ["tenant", "buyer"].includes(role));
  const [savedIds, setSavedIds] = useState(() => (isTenant && cachedUserId === user.id && cachedIds ? cachedIds : new Set()));

  const load = useCallback(async () => {
    if (!isTenant) {
      cachedUserId = "";
      cachedIds = null;
      setSavedIds(new Set());
      return;
    }
    if (cachedUserId === user.id && cachedIds) {
      setSavedIds(new Set(cachedIds));
      return;
    }
    if (!inflight || cachedUserId !== user.id) {
      cachedUserId = user.id;
      inflight = getSavedPropertyIds()
        .then((res) => {
          const next = new Set((res.savedIds || []).map(String));
          cachedIds = next;
          return next;
        })
        .catch(() => new Set())
        .finally(() => { inflight = null; });
    }
    const next = await inflight;
    setSavedIds(new Set(next));
  }, [isTenant, user?.id]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const handleUpdate = (event) => {
      const { propertyId, liked } = event.detail || {};
      if (!propertyId) {
        load();
        return;
      }
      setSavedIds((prev) => {
        const next = new Set(prev);
        if (liked) next.add(propertyId);
        else next.delete(propertyId);
        return next;
      });
    };
    window.addEventListener(EVENT_NAME, handleUpdate);
    return () => window.removeEventListener(EVENT_NAME, handleUpdate);
  }, [load]);

  return { savedIds, isTenant };
}
