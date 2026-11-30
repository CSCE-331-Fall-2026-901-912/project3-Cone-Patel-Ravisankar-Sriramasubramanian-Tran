import { useEffect } from "react";

/**
 * Calls `onEscape` when the Escape key is pressed while the component is mounted.
 * Pass a stable callback (e.g. from useCallback) to avoid re-subscribing every render.
 * @param {() => void} onEscape
 */
export function useEscapeKey(onEscape) {
  useEffect(() => {
    const onKey = (event) => event.key === "Escape" && onEscape();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onEscape]);
}
