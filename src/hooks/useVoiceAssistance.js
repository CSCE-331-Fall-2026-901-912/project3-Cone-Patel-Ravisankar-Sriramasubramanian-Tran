import { useCallback, useEffect, useRef, useState } from "react";

const SPEECH_LOCALES = {
  EN: "en-US",
  ES: "es-ES",
  FR: "fr-FR",
  DE: "de-DE",
  JA: "ja-JP",
  ZH: "zh-CN",
};

const DUPLICATE_WINDOW_MS = 350;

export function speechLocaleForLanguage(language) {
  return SPEECH_LOCALES[language] ?? "en-US";
}

export function createSpeechController(synthesis, Utterance, now = Date.now) {
  let lastText = "";
  let lastSpokenAt = 0;

  function cancel() {
    synthesis?.cancel?.();
    lastText = "";
    lastSpokenAt = 0;
  }

  function speak(text, locale) {
    const message = String(text ?? "").replace(/\s+/g, " ").trim();
    if (!message || !synthesis || typeof Utterance !== "function") return false;

    const time = now();
    if (message === lastText && time - lastSpokenAt < DUPLICATE_WINDOW_MS) return false;

    synthesis.cancel();
    const utterance = new Utterance(message);
    utterance.lang = locale;
    utterance.rate = 0.95;

    const voices = synthesis.getVoices?.() ?? [];
    const language = locale.split("-")[0].toLowerCase();
    const voice = voices.find((candidate) => candidate.lang?.toLowerCase() === locale.toLowerCase())
      ?? voices.find((candidate) => candidate.lang?.toLowerCase().startsWith(`${language}-`));
    if (voice) utterance.voice = voice;

    synthesis.speak(utterance);
    lastText = message;
    lastSpokenAt = time;
    return true;
  }

  return { speak, cancel };
}

function isSpeechSupported() {
  return typeof window !== "undefined"
    && typeof window.speechSynthesis?.speak === "function"
    && typeof window.SpeechSynthesisUtterance === "function";
}

function isHidden(element) {
  if (!element) return true;
  for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
    if (ancestor.hasAttribute("hidden") || ancestor.getAttribute("aria-hidden") === "true") return true;
    const style = window.getComputedStyle(ancestor);
    if (style.display === "none" || style.visibility === "hidden") return true;
  }
  return false;
}

function visibleText(element) {
  if (element.nodeType === Node.TEXT_NODE) return element.textContent ?? "";
  if (!(element instanceof HTMLElement) || isHidden(element)) return "";
  return [...element.childNodes].map(visibleText).join(" ").replace(/\s+/g, " ").trim();
}

function referencedText(element, attribute) {
  const ids = element.getAttribute(attribute)?.split(/\s+/) ?? [];
  return ids
    .map((id) => {
      const label = document.getElementById(id);
      return label ? visibleText(label) : "";
    })
    .filter(Boolean)
    .join(" ");
}

function accessibleName(element) {
  const ariaLabel = element.getAttribute("aria-label")?.trim();
  if (ariaLabel) return ariaLabel;

  const labelledBy = referencedText(element, "aria-labelledby");
  if (labelledBy) return labelledBy;

  if (element.labels?.length) {
    const labels = [...element.labels].map(visibleText).filter(Boolean);
    if (labels.length) return labels.join(" ");
  }

  if (element.tagName === "IMG") return element.alt?.trim() ?? "";
  if (element.tagName === "INPUT" && element.placeholder) return element.placeholder;
  return visibleText(element)
    || element.getAttribute("title")?.trim()
    || "";
}

function selectionState(element) {
  const pressed = element.getAttribute("aria-pressed");
  if (pressed !== null) return pressed === "true" ? "selected" : "unselected";

  const checked = element.getAttribute("aria-checked");
  if (checked !== null) return checked === "true" ? "selected" : "unselected";

  if (element.matches('input[type="checkbox"], input[type="radio"]')) {
    return element.checked ? "selected" : "unselected";
  }

  return "";
}

function groupLabel(element) {
  const fieldset = element.closest("fieldset");
  const legend = fieldset?.querySelector("legend");
  return legend ? visibleText(legend) : "";
}

function focusedElementText(element, t) {
  if (!(element instanceof HTMLElement) || element === document.body || isHidden(element)) return "";

  let name = accessibleName(element);
  const group = groupLabel(element);
  if (group && name && !name.toLowerCase().startsWith(group.toLowerCase())) {
    name = `${group}: ${name}`;
  }

  if (element instanceof HTMLSelectElement) {
    const selected = element.selectedOptions[0] ? visibleText(element.selectedOptions[0]) : "";
    if (selected) name = `${name}: ${selected}`;
    const options = [...element.options]
      .filter((option) => !option.disabled)
      .map(visibleText)
      .filter(Boolean);
    if (options.length) name = `${name}. ${t("Available options")}: ${options.join(", ")}`;
  }

  const state = selectionState(element);
  if (state) name = `${name}, ${t(state)}`;

  if (element.matches(".drink-card, .featured-card")) {
    name = `${name}. ${t("Press Enter to customize.")}`;
  }

  return name;
}

function dialogSnapshot() {
  const dialogs = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')];
  const element = dialogs.reverse().find((candidate) => !isHidden(candidate));
  if (!element) return null;

  const title = accessibleName(element)
    || element.querySelector("h1, h2, h3")?.innerText?.trim()
    || "";
  return { element, title };
}

function screenRoot() {
  const mains = [...document.querySelectorAll("main, .kiosk")];
  return mains.find((element) => !isHidden(element)) ?? null;
}

function readableScreenText(root, t) {
  const parts = [];
  const seen = new Set();
  const spokenControls = new Set();
  const spokenLabels = new Set();
  const blockTags = new Set(["H1", "H2", "H3", "H4", "H5", "H6", "P", "LEGEND", "DT", "DD"]);
  const interactiveSelector = [
    "button",
    "a[href]",
    "input",
    "select",
    "textarea",
    "[role=button]",
    "[role=checkbox]",
    "[role=radio]",
    "[role=option]",
    "[tabindex]:not([tabindex='-1'])",
  ].join(",");

  function add(text) {
    const normalized = String(text ?? "").replace(/\s+/g, " ").trim();
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      parts.push(normalized);
    }
  }

  function visit(element) {
    if (element.nodeType === Node.TEXT_NODE) {
      add(element.textContent);
      return;
    }
    if (!(element instanceof HTMLElement) || isHidden(element)) return;
    if (element.closest("[data-voice-controls]")) return;

    if (element.tagName === "LABEL") {
      if (spokenLabels.has(element)) return;
      const control = element.control;
      if (control) {
        spokenControls.add(control);
        for (const label of control.labels ?? []) spokenLabels.add(label);
        add(focusedElementText(control, t));
        return;
      }
    }

    if (element.matches(interactiveSelector)) {
      if (spokenControls.has(element)) return;
      for (const label of element.labels ?? []) spokenLabels.add(label);
      let text = focusedElementText(element, t);
      if (element.matches("input, select, textarea")) {
        const state = selectionState(element);
        if (state && !text.includes(t(state))) text = `${text}, ${t(state)}`;
      }
      add(text);
      return;
    }

    const hasInteractiveChild = element.querySelector(interactiveSelector);
    if (blockTags.has(element.tagName) && !hasInteractiveChild) {
      add(visibleText(element));
      return;
    }

    if (element.tagName === "LI" && !hasInteractiveChild) {
      add(visibleText(element));
      return;
    }

    for (const child of element.childNodes) visit(child);
  }

  visit(root);
  return parts.join(". ");
}

function isEditableTarget(target) {
  return target instanceof HTMLElement
    && (target.isContentEditable || target.matches('input, textarea, select, [role="textbox"]'));
}

export function useVoiceAssistance({ language, t }) {
  const [enabled, setEnabled] = useState(false);
  const [supported] = useState(isSpeechSupported);
  const enabledRef = useRef(false);
  const languageRef = useRef(language);
  const translateRef = useRef(t);
  const controllerRef = useRef(null);
  const animationFrameRef = useRef(null);
  const delayedAnnouncementRef = useRef(null);
  const lastDialogRef = useRef(null);
  const tabNavigationRef = useRef(false);
  const autoStartDismissedRef = useRef(false);
  const activationMessageRef = useRef("");

  enabledRef.current = enabled;
  languageRef.current = language;
  translateRef.current = t;

  const getController = useCallback(() => {
    if (!supported) return null;
    if (!controllerRef.current) {
      controllerRef.current = createSpeechController(
        window.speechSynthesis,
        window.SpeechSynthesisUtterance
      );
    }
    return controllerRef.current;
  }, [supported]);

  const speak = useCallback((message, allowWhenDisabled = false) => {
    if (!allowWhenDisabled && !enabledRef.current) return false;
    return getController()?.speak(message, speechLocaleForLanguage(languageRef.current)) ?? false;
  }, [getController]);

  const announce = useCallback((message) => speak(message), [speak]);

  const announceAfterRender = useCallback((message) => {
    if (!supported) return;
    if (delayedAnnouncementRef.current !== null) {
      window.clearTimeout(delayedAnnouncementRef.current);
    }
    delayedAnnouncementRef.current = window.setTimeout(() => {
      delayedAnnouncementRef.current = null;
      announce(message);
    }, 0);
  }, [announce, supported]);

  const onboardingMessage = useCallback(() => {
    const translate = translateRef.current;
    return [
      translate("Voice assistance is on."),
      translate("Use Tab and Shift+Tab to move between controls."),
      translate("Press Enter or Space to activate a control."),
      translate("Press Alt+Shift+R or choose Read Current Screen to hear the current screen."),
    ].join(" ");
  }, []);

  const readCurrentScreen = useCallback(() => {
    if (!supported) return;
    const dialog = dialogSnapshot();
    const root = dialog?.element ?? screenRoot();
    const contents = root ? readableScreenText(root, translateRef.current) : "";
    if (contents) speak(contents, true);
  }, [speak, supported]);

  const toggle = useCallback(() => {
    if (!supported) return;

    if (enabledRef.current) {
      enabledRef.current = false;
      autoStartDismissedRef.current = true;
      activationMessageRef.current = "";
      setEnabled(false);
      controllerRef.current?.cancel();
      return;
    }

    enabledRef.current = true;
    autoStartDismissedRef.current = false;
    setEnabled(true);
    speak(onboardingMessage(), true);
  }, [onboardingMessage, speak, supported]);

  useEffect(() => {
    if (!supported) return undefined;

    const onKeyDown = (event) => {
      const readShortcut = event.altKey
        && event.shiftKey
        && !event.ctrlKey
        && !event.metaKey
        && event.key.toLowerCase() === "r";

      if (readShortcut) {
        if (isEditableTarget(event.target)) return;
        event.preventDefault();
        readCurrentScreen();
        return;
      }

      const plainTab = event.key === "Tab"
        && !event.altKey
        && !event.ctrlKey
        && !event.metaKey;
      const autoEnable = plainTab
        && event.shiftKey
        && !enabledRef.current
        && !autoStartDismissedRef.current;

      if (autoEnable) {
        enabledRef.current = true;
        activationMessageRef.current = onboardingMessage();
        setEnabled(true);
      }

      if (!plainTab || !enabledRef.current) return;

      tabNavigationRef.current = true;
      const controller = getController();
      controller?.cancel();
      if (animationFrameRef.current !== null) {
        window.cancelAnimationFrame(animationFrameRef.current);
      }

      animationFrameRef.current = window.requestAnimationFrame(() => {
        animationFrameRef.current = null;
        tabNavigationRef.current = false;
        if (!enabledRef.current) return;
        const text = focusedElementText(document.activeElement, translateRef.current);
        const activationMessage = activationMessageRef.current;
        activationMessageRef.current = "";
        const announcement = [activationMessage, text].filter(Boolean).join(" ");
        if (announcement) speak(announcement, Boolean(activationMessage));
      });
    };

    const onFocusIn = (event) => {
      if (!enabledRef.current) return;
      getController()?.cancel();
      if (tabNavigationRef.current) return;
      const text = focusedElementText(event.target, translateRef.current);
      if (text) speak(text);
    };

    const onPressedClick = (event) => {
      if (!enabledRef.current) return;
      const target = event.target instanceof Element
        ? event.target.closest("button[aria-pressed], [role=button][aria-pressed]")
        : null;
      if (!target || target.closest("[data-voice-controls]")) return;

      window.requestAnimationFrame(() => {
        if (!enabledRef.current || !target.isConnected) return;
        const text = focusedElementText(target, translateRef.current);
        if (text) speak(text);
      });
    };

    const onSelectionChange = (event) => {
      if (!enabledRef.current) return;
      const target = event.target;
      if (!(target instanceof HTMLElement)
        || !target.matches('input[type="checkbox"], input[type="radio"]')) return;

      window.requestAnimationFrame(() => {
        if (!enabledRef.current || !target.isConnected) return;
        const text = focusedElementText(target, translateRef.current);
        if (text) speak(text);
      });
    };

    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("click", onPressedClick, true);
    document.addEventListener("change", onSelectionChange, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("click", onPressedClick, true);
      document.removeEventListener("change", onSelectionChange, true);
      if (animationFrameRef.current !== null) {
        window.cancelAnimationFrame(animationFrameRef.current);
        animationFrameRef.current = null;
      }
    };
  }, [getController, onboardingMessage, readCurrentScreen, speak, supported]);

  useEffect(() => {
    if (!supported || !enabled) {
      lastDialogRef.current = null;
      return undefined;
    }
    if (typeof MutationObserver === "undefined") return undefined;

    lastDialogRef.current = dialogSnapshot();
    const observer = new MutationObserver(() => {
      const previous = lastDialogRef.current;
      const current = dialogSnapshot();
      if (previous?.element === current?.element) return;

      lastDialogRef.current = current;
      const translate = translateRef.current;
      if (previous && current) {
        speak(`${translate("Dialog closed")}. ${translate("Dialog opened")}: ${current.title}.`);
      } else if (current) {
        const prefix = current.element.querySelector("#customize-title")
          ? translate("Customize")
          : translate("Dialog opened");
        speak(`${prefix}: ${current.title}.`);
      } else if (previous) {
        speak(`${translate("Dialog closed")}: ${previous.title}.`);
      }
    });

    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ["aria-hidden", "aria-labelledby", "role"],
      childList: true,
      subtree: true,
    });
    return () => observer.disconnect();
  }, [enabled, speak, supported]);

  useEffect(() => () => {
    if (delayedAnnouncementRef.current !== null) {
      window.clearTimeout(delayedAnnouncementRef.current);
    }
    controllerRef.current?.cancel();
  }, []);

  return { enabled, supported, toggle, announce, announceAfterRender, readCurrentScreen };
}
