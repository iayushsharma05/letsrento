import { useEffect, useRef } from "react";
import { readConversation } from "../services/propertyApi";

// The conversation component is keyed by account, property and participant.
export function useSeenMessages(scrollPane, propertyId, participant, messageCount, expanded) {
  const acknowledged = useRef(new Set());

  useEffect(() => {
    const pane = scrollPane.current;
    if (!pane || !participant || !messageCount) return;
    const visible = new Set();
    let retry;
    let stopped = false;

    const submit = () => {
      if (stopped || document.hidden || !document.hasFocus() || !visible.size ||
          getComputedStyle(pane).visibility !== "visible") return;
      const ids = [...visible].filter((id) => !acknowledged.current.has(id)).slice(0, 100);
      if (!ids.length) return;
      ids.forEach((id) => acknowledged.current.add(id));
      readConversation(propertyId, participant, ids).then(({ updated }) => {
        if (updated) window.dispatchEvent(new Event("letsrento:notifications-updated"));
      }).catch(() => {
        ids.forEach((id) => acknowledged.current.delete(id));
        if (!stopped) {
          clearTimeout(retry);
          retry = setTimeout(submit, 5000);
        }
      });
    };

    // The viewport and scroll container both clip messages. The mobile offer
    // panel also hides the thread without changing the bubbles' positions.
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const id = entry.target.dataset.unseenId;
        // A refresh may have removed the attribute before the observer callback ran.
        if (!id) continue;
        if (entry.isIntersecting && (entry.intersectionRatio >= 0.5 || entry.intersectionRect.height >= 80)) {
          visible.add(id);
        } else {
          visible.delete(id);
        }
      }
      submit();
    }, { threshold: [0, 0.1, 0.25, 0.5, 1] });
    pane.querySelectorAll("[data-unseen-id]").forEach((element) => observer.observe(element));
    window.addEventListener("focus", submit);
    window.addEventListener("resize", submit);
    document.addEventListener("visibilitychange", submit);
    return () => {
      stopped = true;
      clearTimeout(retry);
      observer.disconnect();
      window.removeEventListener("focus", submit);
      window.removeEventListener("resize", submit);
      document.removeEventListener("visibilitychange", submit);
    };
  }, [scrollPane, propertyId, participant, messageCount, expanded]);
}
