import { useEffect } from "react";

export function useEscapeKey(onEscape) {
  useEffect(() => {
    const onKey = (event) => event.key === "Escape" && onEscape();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onEscape]);
}
