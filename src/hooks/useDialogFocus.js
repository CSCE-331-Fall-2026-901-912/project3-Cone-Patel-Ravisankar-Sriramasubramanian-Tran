import { useEffect, useRef } from "react";

// Open dialogs, newest last. Only the top one handles Tab, so a dialog opened
// over another (e.g. the idle warning over rewards sign-in) keeps focus to itself.
const openDialogs = [];

const FOCUSABLE =
  'a[href], area[href], button, input:not([type="hidden"]), select, textarea, [tabindex]';

/** Elements in `container` a keyboard user can Tab to, in page order. */
function focusableIn(container) {
  return [...container.querySelectorAll(FOCUSABLE)].filter((element) =>
    !element.matches(":disabled")
    && element.tabIndex >= 0
    && element.getClientRects().length > 0
    && !element.closest('[aria-hidden="true"]')
  );
}

/**
 * Keyboard focus for a modal dialog:
 * - moves focus into the dialog when it opens (unless something in it, such as
 *   an autoFocus button, already has focus);
 * - keeps Tab and Shift+Tab cycling through the dialog's own controls;
 * - when it closes, puts focus back on whatever was focused before it opened
 *   (usually the button that opened it).
 * @param {import("react").RefObject<HTMLElement>} ref The dialog element.
 * @param {boolean} [active] For a dialog that's always mounted but only sometimes
 *   shown: true while it's open.
 */
export function useDialogFocus(ref, active = true) {
  const openerRef = useRef(null);
  const wasActive = useRef(false);
  if (active && !wasActive.current) {
    // Read while rendering, before an autoFocus inside the dialog moves focus.
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }
  wasActive.current = active;

  useEffect(() => {
    const dialog = ref.current;
    if (!active || !dialog) return undefined;
    const opener = openerRef.current;
    openDialogs.push(dialog);

    function keepFocusInDialog(event) {
      if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) return;
      if (openDialogs[openDialogs.length - 1] !== dialog) return;
      const items = focusableIn(dialog);
      const first = items[0];
      const last = items[items.length - 1];
      const current = document.activeElement;
      if (!first) {
        event.preventDefault();
        dialog.focus();
      } else if (event.shiftKey && (current === first || !dialog.contains(current))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (current === last || !dialog.contains(current))) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", keepFocusInDialog, true);
    if (!dialog.contains(document.activeElement)) {
      if (!dialog.hasAttribute("tabindex")) dialog.setAttribute("tabindex", "-1");
      (focusableIn(dialog)[0] ?? dialog).focus();
    }

    return () => {
      document.removeEventListener("keydown", keepFocusInDialog, true);
      openDialogs.splice(openDialogs.indexOf(dialog), 1);
      // Return focus only if it was left in the dialog (or lost when the dialog
      // went away), never taking it from something that moved it on purpose.
      const current = document.activeElement;
      const lost = !current || current === document.body || dialog.contains(current);
      if (lost && opener?.isConnected && !opener.matches(":disabled")) opener.focus();
    };
  }, [active, ref]);
}
