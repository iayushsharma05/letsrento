import { useCallback, useEffect, useRef, useState } from "react";
import { useLiveRefresh } from "../services/live";

// Each panel loads independently. Coalesce bursts without dropping a trailing refresh.
export function useFeed(load, interval = 10000) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const refresh = useRef(null);
  useEffect(() => {
    let active = true;
    let busy = false;
    let queued = false;
    const update = async () => {
      if (busy) { queued = true; return; }
      busy = true;
      try {
        const result = await load();
        if (active) {
          setData(result);
          setError("");
        }
      } catch (err) {
        if (active) setError(err.response?.data?.message || "Could not refresh. Retrying…");
      } finally {
        busy = false;
        if (active && queued) {
          queued = false;
          update();
        }
      }
    };
    refresh.current = update;
    update();
    return () => { active = false; };
  }, [load]);
  useLiveRefresh(useCallback((type) => {
    if (type === "ready" && !data) return;
    refresh.current?.();
  }, [data]), interval);
  return { data, error };
}
