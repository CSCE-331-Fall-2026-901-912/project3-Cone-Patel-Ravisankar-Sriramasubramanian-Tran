import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useDialogFocus } from "../hooks/useDialogFocus.js";
import { SHOP_NAME, byName, sortCategories, SIZES, TOPPINGS } from "../data/menu.js";
import { placeOrder, itemPrice, orderTotals } from "../data/orders.js";
import { money } from "../data/store.js";
import CustomizeDialog, { itemSummary } from "../components/CustomizeDialog.jsx";
import OrderReview from "../components/OrderReview.jsx";
import PreferenceQuiz from "../components/PreferenceQuiz.jsx";
import Receipt from "../components/Receipt.jsx";
import { WeatherBanner } from "../components/Weather.jsx";
import { getAvailableFlavorPreferences } from "../data/drinkRecommendations.js";
import RewardsSignIn from "../components/RewardsSignIn.jsx";
import RewardsPanel from "../components/RewardsPanel.jsx";
import BobaCupProgress from "../components/BobaCupProgress.jsx";
import CupDesigner from "../components/CupDesigner.jsx";
import KioskPayment from "../components/KioskPayment.jsx";
import { drinkImageUrl } from "../data/drinkImages.js";
import CupArt, { describeDesign } from "../components/CupArt.jsx";
import { fetchCupDesign, CUP_COLORS, LID_COLORS, STRAW_COLORS, PATTERNS, TEXT_COLORS, STICKERS } from "../data/cupDesigns.js";
import { fetchRewardsAccount, fetchRewardsStatus, rewardChoices, rewardsEstimate, signOutRewards } from "../data/rewards.js";
import FeaturedDrinks from "../components/FeaturedDrinks.jsx";
import { API_URL, fetchPopularDrinks } from "../data/api.js";
import { FEATURED_TAB, STAFF_PICKS, buildFeaturedSections } from "../data/featuredDrinks.js";
import VoiceAssistanceControls from "../components/VoiceAssistanceControls.jsx";
import AddedToBag, { ADDED_TO_BAG_MS } from "../components/AddedToBag.jsx";
import { useVoiceAssistance } from "../hooks/useVoiceAssistance.js";

// Signed-in rewards customers are signed out after this much inactivity
// (a warning shows first), so the next customer can't use their account.
const IDLE_MS = 60 * 1000;
const IDLE_WARNING_SECONDS = 15;

/** Greeting for the time of day on the kiosk's clock. */
function greeting(hour = new Date().getHours()) {
  if (hour < 12) return "Good morning!";
  if (hour < 17) return "Good afternoon!";
  return "Good evening!";
}

/**
 * Customer self-service kiosk: browse and search the menu, customize drinks,
 * take the preference quiz, review and place card orders, and optionally sign
 * in to rewards. All visible text goes through t() for the language picker.
 */
export default function CustomerKiosk({onResetAssistant, language, setLanguage}) {
  const [menu, setMenu] = useState([]);
  const [category, setCategory] = useState("");
  const [loading, setLoading] = useState(true);
  const [menuError, setMenuError] = useState("");
  const [search, setSearch] = useState("");
  const [translations, setTranslations] = useState({});
  const [translationLoading, setTranslationLoading] = useState(false);
  const [popular, setPopular] = useState([]); // best sellers for the front page
  // Brief full-screen "Added to bag" after a drink is added (a key that restarts its animation).
  const [addedToast, setAddedToast] = useState(null);
  const addedToastTimer = useRef(null);
  useEffect(() => () => clearTimeout(addedToastTimer.current), []);

  const categories = sortCategories(new Set(menu.map((drink) => drink.category)));

  // Translated text when available, otherwise the original English.
  function t(text) {
    if (language === "EN") return text;

    return translations[language]?.[text] || text;
  }

  const voice = useVoiceAssistance({ language, t });
  const voiceControls = (
    <VoiceAssistanceControls
      enabled={voice.enabled}
      supported={voice.supported}
      onToggle={voice.toggle}
      onReadCurrentScreen={voice.readCurrentScreen}
      t={t}
    />
  );

  // Fetch translations when the language (or menu) changes. Only phrases not
  // already translated are sent, in batches of 50 (the server's limit).
  useEffect(() => {
    if (language === "EN" || menu.length === 0) {
      setTranslationLoading(false);
      return;
    }

    let cancelled = false;


    // All text we want to translate.
    const texts = [
      // Header and search
      "Self-service ordering",
      "Added to bag!",
      "Good morning!",
      "Good afternoon!",
      "Good evening!",
      FEATURED_TAB,
      "Staff Picks",
      "Hand-picked by our team",
      "Customer Favorites",
      "What everyone keeps ordering",
      ...STAFF_PICKS.map((pick) => pick.blurb),
      "points with this order",
      "Reward unlocked!",
      "Find Your Perfect Drink",
      "Not sure what to pick?",
      "Take the Drink Quiz",
      "Language:",
      "Accessibility controls",
      "Voice guide",
      "Read screen",
      "Voice assistance is unavailable in this browser.",
      "Voice assistance is on.",
      "Use Tab and Shift+Tab to move between controls.",
      "Press Enter or Space to activate a control.",
      "Press Alt+Shift+R or choose Read screen to hear the current screen.",
      "Dialog opened",
      "Dialog closed",
      "Customize",
      "selected",
      "unselected",
      "Press Enter to customize.",
      "Available options",
      "added to your order.",
      "removed from your order.",
      "Quantity updated to",
      "Order summary.",
      "Your order total is",
      "Order placed.",
      // Payment step
      "Continue to Payment",
      "How would you like to pay?",
      "Card",
      "Cash",
      "Credit or debit card, paid here",
      "Pay at the counter",
      "Back to order review",
      "Pay with card",
      "Tap, insert or swipe your card on the card reader.",
      "Processing payment…",
      "Pay",
      "by card",
      "Choose a different way to pay",
      "Demo kiosk: no real card is charged.",
      "Pay with cash",
      "Place your order now, then pay",
      "in cash at the counter.",
      "Show the cashier your order number.",
      "Place order",
      "Please pay",
      "Search drinks",
      "Search for Taro, Mango, Milk Tea...",
      "Clear",
      "drink",
      "drinks",
      "item",
      "items",
      "found",
      "Loading menu...",
      "No drinks found. Try another search or clear your search.",

      // Cart
      "Your Order",
      "No drinks yet.",
      "Remove",
      "Edit",
      "Save Changes",
      "updated.",
      "Subtotal",
      "Tax",
      "Total",
      "Review Order",
      "Clear Order",
      "Are you sure you want to clear your cart?",

      // Customization popup

      "Size",
      ...SIZES.map(({ label }) => label),
      "Sugar",
      "Ice",
      "Hot",
      "No Ice",
      "Less Ice",
      "Regular Ice",
      "Extra Ice",
      "Toppings",
      "Cream",
      "Flavors",
      ...TOPPINGS.map(({ name }) => name),
      "Remove one",
      "Add another",
      "Cold drinks only",
      "Topping limit reached",
      "Removed",
      "Quantity",
      "Decrease quantity",
      "Increase quantity",
      "Cancel",
      "Add to Order",
      "sugar",

      // Preference quiz
      "Your drink recommendations",
      "Which drink category sounds good?",
      "How sweet do you like your drink?",
      "Which named flavor sounds good?",
      "Which toppings would you like?",
      "No preference",
      "No toppings",
      "Quiz progress",
      "Question",
      "of",
      "Next",
      "Back",
      "Exit",
      "Top recommendations",
      "Recommendation",
      "Retake Quiz",
      "Customize this drink",
      "Matches your category preference.",
      "Matches your flavor preference.",
      "Available menu suggestion; customize it to your taste.",
      "These suggestions match your category or flavor selections.",
      "These are available suggestions, not personalized matches.",
      "There are no available drinks to recommend right now.",
      "No drinks are currently available for recommendations.",
      ...getAvailableFlavorPreferences(menu).map((preference) => preference.label),

      // Review Order page
      "Review Your Order",
      "Check your drinks before you place your order.",
      "Your order is empty.",
      "Back to Menu",
      "Drinks in your order",
      "each",
      "Summary",
      "Confirm & Place Order",
      "Quantity of",
      "Decrease quantity of",
      "Increase quantity of",
      "Order total",
      "Submitting…",

      // Rewards
      "Boba Bliss Rewards",
      "Your rewards",
      "Sign in with email",
      "Sign in for rewards",
      "Sign out",
      "Earn",
      "points per $1 and get up to",
      "Rewards sign-in is unavailable right now. You can still order as a guest.",
      "Choose a reward when you review your order.",
      "points",
      "pts",
      "off",
      "available",
      "more points to",
      "You can use the biggest reward!",
      "Enter your email to earn",
      "points for every $1. We'll email you a code to sign in.",
      "Email address",
      "Email endings",
      "Continue as guest",
      "Sending…",
      "Wait",
      "Email me a code",
      "We only use your email for rewards sign-in codes.",
      "Enter your code",
      "We emailed a 6-digit code to",
      "Didn't receive your code? Check your spam or junk folder.",
      "Code expires in",
      "This code has expired. Request a new code.",
      "Verification code",
      "Checking…",
      "Resend code in",
      "Resend code",
      "Change email",
      "You're enrolled!",
      "Welcome back!",
      "Your Boba Bliss Rewards account is ready. You'll earn",
      "points for every $1 on this order.",
      "You have",
      "points.",
      "Start ordering",
      "Number pad",
      "Delete",
      "Tries left:",
      "Enter a valid email address",
      "Please wait before requesting another code.",
      "Too many codes were requested for this email. Try again later.",
      "We can't send more codes right now. Please try again later.",
      "Too many requests from this kiosk. Please wait a moment.",
      "Email sign-in is unavailable right now. You can still order as a guest.",
      "Enter the 6-digit code from the email",
      "That code isn't right. Check the email and try again.",
      "That code has expired or was already used. Request a new code.",
      "Too many tries. Request a new code to try again.",
      "Can't reach the server. Check the connection and try again.",
      "Use a reward",
      "No reward this time",
      "Not enough points",
      "Order subtotal must be more than the reward",
      "Reward",
      "You'll earn about",
      "points on this order.",
      "Points earned",
      "Points redeemed",
      "New balance",
      "Your rewards sign-in ended. Sign in again or place the order as a guest.",
      "Continue",
      "points for every $1. New here? We'll email you a code to join.",
      "Verify to redeem",
      "Emailing you a code…",
      "To use your points, verify it's you with a code we email you.",
      "Welcome! Let's get you enrolled",
      "You'll earn points on this order. To use a reward, verify your email when you review your order.",
      "Verify your email to use a reward.",
      "You're earning points on this order. Verify your email to use a reward.",
      "Your rewards check-in has ended. Enter your email again or check out as a guest.",
      "Verify your email to redeem points.",
      "No rewards account found for that email.",
      "First name",
      "Are you still there?",
      "For your privacy, we'll sign you out of rewards in",
      "seconds.",
      "I'm still here",
      "You were signed out of rewards.",

      // Cup / sticker designer
      "Cup designs",
      "earn",
      "more points to unlock your own cup and stickers.",
      "Progress to cup designs",
      "Cup designs unlocked!",
      "Make a cup that's all yours.",
      "Edit your cup",
      "Design your cup",
      "Your cup design was saved.",
      "Your design is saved to your rewards account. You can add it to any order.",
      "Cancel",
      "Cup preview",
      "Drag stickers to move them. With a keyboard: Tab to a sticker, then use the arrow keys to move, + and − to resize, [ and ] to rotate, and Delete to remove.",
      "Cup color",
      "Lid",
      "Straw",
      "Pattern",
      "Stickers",
      "Add",
      "sticker",
      "stickers",
      "sticker added.",
      "sticker removed.",
      "All stickers removed.",
      "You've added the most stickers a cup can hold.",
      "Selected",
      "Size",
      "Turn",
      "Remove sticker",
      "Remove all stickers",
      "Done",
      "Cup text",
      "Name or message",
      "optional",
      "characters",
      "Text color",
      "Use only letters, numbers, spaces and simple punctuation in your cup text.",
      "Cup designs unlock at 200 lifetime points.",
      "Start over",
      "Saving…",
      "Save my cup",
      "Use my cup design",
      "on every drink in this order",
      "Your custom cup",
      "Your drinks will come in your custom cup!",
      "cup",
      ...[CUP_COLORS, LID_COLORS, STRAW_COLORS, PATTERNS, TEXT_COLORS, STICKERS].flatMap((list) =>
        list.map((option) => option.label)
      ),

      // Weather banner
      "Today's weather",
      "Clear",
      "Partly cloudy",
      "Cloudy",
      "Foggy",
      "Drizzle",
      "Rain",
      "Snow",
      "Thunderstorms",
      "Unknown",
      "Rainy day? Warm up with a cozy milk tea.",
      "It's hot out! Cool off with an iced fruit tea.",
      "Chilly today. A warm milk tea hits the spot.",
      "Perfect weather for a classic milk tea.",
      "Translating...",

      // Confirmation page
      "Thank you!",
      "Your order number is",
      "We'll call your number when your drinks are ready.",
      "Start a new order",

      // Menu categories and drink names
      ...menu.map((drink) => drink.name),
      ...menu.map((drink) => drink.category),
    ];

    const uniqueTexts = [...new Set(texts)];

    async function fetchTranslations() {
      setTranslationLoading(true);

      const existing = translations[language] || {};
      const missingTexts = uniqueTexts.filter((text) => !existing[text]);
      const batchSize = 50;
      let failedCount = 0;

      try {
        for (let i = 0; i < missingTexts.length; i += batchSize) {
          if (cancelled) return;

          const batch = missingTexts.slice(i, i + batchSize);

          try {
            const response = await fetch(`${API_URL}/api/translate`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                text: batch,
                targetLang: language,
              }),
            });

            if (!response.ok) {
              const data = await response.json().catch(() => ({}));
              throw new Error(
                data.error || `Translation failed (HTTP ${response.status})`
              );
            }

            const data = await response.json();
            if (
              !Array.isArray(data.translations) ||
              data.translations.length !== batch.length
            ) {
              throw new Error(
                "Translation response did not match the requested batch."
              );
            }

            const translatedEntries = data.translations.map((item, index) => {
              if (
                item.text !== batch[index] ||
                typeof item.translatedText !== "string" ||
                !item.translatedText.trim()
              ) {
                throw new Error(`No translation returned for "${batch[index]}".`);
              }

              return [batch[index], item.translatedText];
            });

            if (!cancelled) {
              setTranslations((current) => ({
                ...current,
                [language]: {
                  ...current[language],
                  ...Object.fromEntries(translatedEntries),
                },
              }));
            }
          } catch (error) {
            if (cancelled) return;
            failedCount += batch.length;
            console.error(`Translation batch failed for ${language}:`, error);
          }
        }

        if (failedCount > 0) {
          console.warn(`${failedCount} translations failed for ${language}`);
        }
      } finally {
        if (!cancelled) {
          setTranslationLoading(false);
        }
      }
    }

    fetchTranslations();

    return () => {
      cancelled = true;
    };
  }, [language, menu]);

  // Load the menu once; only available drinks are shown.
  useEffect(() => {
    const controller = new AbortController();

    async function fetchMenu() {
      try {

        const response = await fetch(`${API_URL}/api/menu`, {
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error("Failed to load menu");
        }

        const data = await response.json();

        // Convert PostgreSQL fields to the format used by the kiosk.
        const formattedMenu = data.items
          .filter((item) => item.availability)
          .map((item) => ({
            id: item.menu_id,
            name: item.item_name,
            category: item.category,
            price: Number(item.price),
            active: item.availability,
            imageVersion: item.image_version ?? null, // set when a manager uploaded a photo
            imageHidden: item.image_hidden === true, // the manager removed the built-in photo
          }))
          .sort(byName); // drink cards A to Z in every category

        setMenu(formattedMenu);

        // Start on the Featured tab; keep the customer's tab if the menu reloads.
        setCategory((current) =>
          current === FEATURED_TAB || formattedMenu.some((item) => item.category === current)
            ? current
            : FEATURED_TAB
        );
      } catch (error) {
        if (error.name !== "AbortError") {
          console.error("Menu API error:", error);
          setMenuError("Unable to load menu. Please try again.");
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    fetchMenu();

    return () => controller.abort();
  }, []);

  // Best sellers for the front page. If this fails, only staff picks are shown.
  useEffect(() => {
    const controller = new AbortController();
    fetchPopularDrinks(controller.signal)
      .then(setPopular)
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const [customizing, setCustomizing] = useState(null); // drink being customized
  const [editingLine, setEditingLine] = useState(null); // order line being edited, if any
  const [cart, setCart] = useState([]);
  const [reviewing, setReviewing] = useState(false); // showing the order review step
  const [paymentOpen, setPaymentOpen] = useState(false); // card or cash step after review
  const [confirmation, setConfirmation] = useState(null); // the placed order, shown after checkout
  const [showReceipt, setShowReceipt] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [quizOpen, setQuizOpen] = useState(false);
  const [quizCustomization, setQuizCustomization] = useState(null);
  const quizButtonRef = useRef(null);
  const restoreQuizFocusRef = useRef(false);

  useEffect(() => {
    if (!quizOpen && restoreQuizFocusRef.current) {
      quizButtonRef.current?.focus();
      restoreQuizFocusRef.current = false;
    }
  }, [quizOpen]);

  // Customer rewards. The sign-in token is kept only in memory.
  const [rewardsStatus, setRewardsStatus] = useState(null);
  // Verified: { token, expiresAt, account, verified: true }. Earn-only check-in:
  // { earnTicket, email, expiresAt, account, verified: false } (email is kept only
  // so the customer can verify to redeem, and is cleared with everything else).
  const [rewardsSession, setRewardsSession] = useState(null);
  const [signInOpen, setSignInOpen] = useState(false);
  const [verifyOpen, setVerifyOpen] = useState(false); // earn-only customer verifying to redeem
  const [redeemPoints, setRedeemPoints] = useState(0);
  const [rewardsNotice, setRewardsNotice] = useState("");
  const [idleCountdown, setIdleCountdown] = useState(null);
  const idleRef = useRef(null);
  const cartHeadingRef = useRef(null);
  const cartListRef = useRef(null);
  const sideRef = useRef(null);
  useDialogFocus(idleRef, idleCountdown !== null);
  const tokenRef = useRef(null);
  const checkoutKeyRef = useRef(null);
  const checkoutSignatureRef = useRef(null);
  // Cup / sticker designer: unlocks at 200 lifetime points.
  const [cupDesignInfo, setCupDesignInfo] = useState(null);
  const [designerOpen, setDesignerOpen] = useState(false);
  const [useCupDesign, setUseCupDesign] = useState(true); // on by default once a design is saved

  useEffect(() => {
    fetchRewardsStatus()
      .then(setRewardsStatus)
      .catch(() => setRewardsStatus({ rewardsAvailable: false, emailAvailable: false }));
  }, []);

  useEffect(() => {
    tokenRef.current = rewardsSession?.token ?? null;
  }, [rewardsSession]);

  // Load the customer's cup design (and whether it's unlocked) after they sign in.
  const rewardsToken = rewardsSession?.token ?? null;
  useEffect(() => {
    setCupDesignInfo(null);
    if (!rewardsToken) return undefined;
    let current = true;
    fetchCupDesign(rewardsToken)
      .then((info) => current && setCupDesignInfo(info))
      .catch(() => {}); // the designer just stays hidden
    return () => {
      current = false;
    };
  }, [rewardsToken]);

  // Forget the customer: email, points and token. Ends the sign-in on the server.
  function clearRewards({ notice = "", endOnServer = true } = {}) {
    if (endOnServer && tokenRef.current) signOutRewards(tokenRef.current);
    tokenRef.current = null;
    checkoutKeyRef.current = null;
    checkoutSignatureRef.current = null;
    setRewardsSession(null);
    setSignInOpen(false);
    setVerifyOpen(false);
    setRedeemPoints(0);
    setRewardsNotice(notice);
    setCupDesignInfo(null);
    setDesignerOpen(false);
    setUseCupDesign(true);
  }

  // Leaving the kiosk or closing the page ends the sign-in too.
  useEffect(() => {
    const endSignIn = () => tokenRef.current && signOutRewards(tokenRef.current);
    window.addEventListener("pagehide", endSignIn);
    return () => {
      window.removeEventListener("pagehide", endSignIn);
      endSignIn();
    };
  }, []);

  // The server ends sign-ins after 15 minutes; match it here.
  useEffect(() => {
    if (!rewardsSession) return undefined;
    const timer = window.setTimeout(
      () => clearRewards({ notice: "You were signed out of rewards.", endOnServer: false }),
      Math.max(0, rewardsSession.expiresAt - Date.now())
    );
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rewardsSession]);

  // Inactivity: warn, then reset the kiosk for the next customer.
  const rewardsActive = Boolean(rewardsSession || signInOpen || verifyOpen || confirmation?.rewards);
  useEffect(() => {
    if (!rewardsActive) {
      setIdleCountdown(null);
      return undefined;
    }
    let timer;
    const restart = () => {
      window.clearTimeout(timer);
      setIdleCountdown(null);
      timer = window.setTimeout(() => setIdleCountdown(IDLE_WARNING_SECONDS), IDLE_MS);
    };
    const events = ["pointerdown", "keydown", "touchstart", "wheel"];
    events.forEach((name) => window.addEventListener(name, restart, { passive: true }));
    restart();
    return () => {
      window.clearTimeout(timer);
      events.forEach((name) => window.removeEventListener(name, restart));
    };
  }, [rewardsActive]);

  useEffect(() => {
    if (idleCountdown === null) return undefined;
    if (idleCountdown <= 0) {
      resetKiosk();
      return undefined;
    }
    const timer = window.setTimeout(() => setIdleCountdown((n) => (n === null ? null : n - 1)), 1000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idleCountdown]);

  function confirmClearOrder() {
    if (submitting || cart.length === 0) return;

    const confirmed = window.confirm(
      t("Are you sure you want to clear the entire order?")
    );

    if (!confirmed) return;

    resetKiosk();
  }

  // Back to a fresh kiosk home screen.
  function resetKiosk() {
    onResetAssistant?.();

    if (voice.enabled) voice.toggle();
    clearRewards();
    setIdleCountdown(null);
    setCart([]);
    setReviewing(false);
    setPaymentOpen(false);
    setConfirmation(null);
    setShowReceipt(false);
    setCustomizing(null);
    setQuizCustomization(null);
    setQuizOpen(false);
    setSubmitError("");
    setCategory(FEATURED_TAB); // the next customer starts on Featured
  }

  function handleSignedIn(session) {
    setRewardsSession(session.earnTicket
      ? {
        earnTicket: session.earnTicket,
        email: session.email,
        expiresAt: session.expiresAt,
        account: session.account,
        verified: false,
      }
      : { token: session.token, expiresAt: session.expiresAt, account: session.account, verified: true });
    checkoutKeyRef.current = null;
    checkoutSignatureRef.current = null;
    setSignInOpen(false);
    setVerifyOpen(false);
    setRedeemPoints(0);
    setRewardsNotice("");
  }

  const { subtotal, tax, total } = orderTotals(cart);
  const drinkCount = cart.reduce((sum, item) => sum + item.quantity, 0);

  // Desktop: only the drink list scrolls. The rewards box, "Your Order", the
  // totals and both buttons keep their full size, so the list gets whatever
  // height is left on screen (from where the column starts, so it also fits
  // before the page is scrolled). When it scrolls it ends halfway through a
  // drink, so customers can see there are more below. It always shows at least
  // two drinks and half of the third.
  useLayoutEffect(() => {
    const desktop = window.matchMedia("(min-width: 901px)");
    let lastRoom = null;
    function fitOrderList(force = true) {
      const side = sideRef.current;
      const list = cartListRef.current;
      if (!side || !list) return;
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const top = Math.max(side.getBoundingClientRect().top, rem);
      const room = desktop.matches ? Math.round(window.innerHeight - top - rem) : null;
      if (!force && room === lastRoom) return;
      lastRoom = room;
      list.style.maxHeight = "";
      if (room === null) return;
      const extra = side.getBoundingClientRect().height - room;
      if (extra <= 0) return;
      const items = [...list.children];
      const middleOf = (item) => item.offsetTop - list.offsetTop + item.offsetHeight / 2;
      // Never shorter than two and a half drinks; on a short screen the page scrolls instead.
      const minimum = items.length > 2 ? middleOf(items[2]) : list.clientHeight;
      const space = Math.max(minimum, list.clientHeight - extra);
      let height = 0;
      for (const item of items) {
        const middle = middleOf(item);
        if (middle > space) break;
        height = middle;
      }
      list.style.maxHeight = `${Math.round(height > 0 ? height : space)}px`;
    }
    let frame = 0;
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; fitOrderList(false); });
    };
    const onResize = () => fitOrderList();
    fitOrderList();
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll);
    };
  }, [cart, rewardsSession, cupDesignInfo, rewardsNotice, language, translations]);

  /** Phone order bar: scroll down to the order panel and move focus to it. */
  function showCart() {
    const heading = cartHeadingRef.current;
    if (!heading) return;
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    heading.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    heading.focus({ preventScroll: true });
  }

  // Drop a chosen reward that no longer fits the order (e.g. a drink was removed).
  useEffect(() => {
    if (!redeemPoints || !rewardsSession) return;
    const choice = rewardChoices(rewardsSession.account.points, subtotal).find((c) => c.points === redeemPoints);
    if (!choice?.enoughPoints || !choice?.fitsOrder) setRedeemPoints(0);
  }, [subtotal, redeemPoints, rewardsSession]);


  // Search all categories when typing; otherwise show the selected category.
  const searchTerm = search.trim().toLowerCase();

  const featured = buildFeaturedSections(menu, popular);
  const hasFeatured = featured.staffPicks.length > 0 || featured.favorites.length > 0;
  // Featured is the first tab. If nothing can be featured, show the first real category.
  const tabs = hasFeatured ? [FEATURED_TAB, ...categories] : categories;
  const activeTab = tabs.includes(category) ? category : tabs[0] ?? "";
  const showingFeatured = !searchTerm && activeTab === FEATURED_TAB;

  // The category row scrolls sideways: keep the current category in view
  // (e.g. back to Featured at the start when the kiosk resets).
  const categoryTabsRef = useRef(null);
  useEffect(() => {
    const row = categoryTabsRef.current;
    const tab = row?.querySelector(".tab-active");
    if (!row || !tab) return;
    const left = tab.offsetLeft - row.offsetLeft;
    if (left < row.scrollLeft || left + tab.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollTo({ left: Math.max(0, left - 4), behavior: "smooth" });
    }
  }, [activeTab]);

  // Points this order would earn (after any reward), previewed on the rewards cup.
  const pendingPoints = rewardsSession && cart.length > 0
    ? rewardsEstimate(cart, redeemPoints).pointsEarned
    : 0;

  const filteredMenu = menu.filter((drink) => {
    if (searchTerm) {
      return drink.name.toLowerCase().includes(searchTerm);
    }

    return drink.category === activeTab;
  });

  function addToCart(item) {
    checkoutKeyRef.current = null;
    checkoutSignatureRef.current = null;
    if (editingLine) {
      // Editing: replace that line in place, keeping its spot in the order.
      setCart((current) => current.map((line) =>
        line.cartId === editingLine.cartId ? { ...item, cartId: line.cartId } : line));
      voice.announceAfterRender(`${t(item.name)} ${t("updated.")}`);
      cancelCustomization();
      return;
    }
    setCart((current) => [...current, { ...item, cartId: crypto.randomUUID() }]);
    voice.announceAfterRender(`${item.quantity} × ${t(item.name)} ${t("added to your order.")}`);
    cancelCustomization();
    showAddedToast();
  }

  /** Reopens the customize popup for an order line, with its choices selected. */
  function editLine(line) {
    const drink = menu.find((d) => d.id === line.drinkId)
      ?? { id: line.drinkId, name: line.name, price: line.basePrice, category: "" };
    setQuizCustomization(null);
    setEditingLine(line);
    setCustomizing(drink);
  }

  /** Shows the full-screen "Added to bag" for a moment (a new add restarts it). */
  function showAddedToast() {
    clearTimeout(addedToastTimer.current);
    setAddedToast(Date.now());
    addedToastTimer.current = setTimeout(() => setAddedToast(null), ADDED_TO_BAG_MS);
  }

  function openCustomization(drink) {
    setQuizCustomization(null);
    setCustomizing(drink);
  }

  function chooseRecommendation(drink, answers) {
    setQuizCustomization({
      initialSugar: answers.sweetness || undefined,
      initialToppings:
        Array.isArray(answers.toppings) && answers.toppings.length > 0
          ? answers.toppings
          : undefined,
    });
    setCustomizing(drink);
    setQuizOpen(false);
  }

  function exitQuiz() {
    restoreQuizFocusRef.current = true;
    setQuizOpen(false);
  }

  function cancelCustomization() {
    setCustomizing(null);
    setEditingLine(null);
    setQuizCustomization(null);
  }

  function changeQuantity(cartId, quantity) {
    if (quantity < 1) return;
    checkoutKeyRef.current = null;
    checkoutSignatureRef.current = null;
    setCart(cart.map((i) => (i.cartId === cartId ? { ...i, quantity } : i)));
    voice.announce(`${t("Quantity updated to")} ${quantity}.`);
  }

  function removeFromCart(cartId) {
    const removed = cart.find((item) => item.cartId === cartId);
    checkoutKeyRef.current = null;
    checkoutSignatureRef.current = null;
    setCart(cart.filter((i) => i.cartId !== cartId));
    if (removed) voice.announce(`${t(removed.name)} ${t("removed from your order.")}`);
  }

  function reviewOrder() {
    const summary = cart.map((item) => (
      `${item.quantity} × ${t(item.name)}, ${itemSummary(item, t)}, ${money(itemPrice(item))}`
    ));
    const reviewedTotal = rewardsSession
      ? rewardsEstimate(cart, redeemPoints).total
      : orderTotals(cart).total;
    setReviewing(true);
    voice.announceAfterRender([
      t("Order summary."),
      ...summary,
      `${t("Your order total is")} ${money(reviewedTotal)}.`,
    ].join(" "));
  }

  /** Places the order once the customer has chosen how to pay. */
  async function checkout(payment = "Card") {
    if (submitting || cart.length === 0) return;
    setSubmitting(true);
    setSubmitError("");
    const signature = JSON.stringify({
      cart,
      payment,
      rewards: rewardsSession
        ? {
          token: rewardsSession.token ?? null,
          earnTicket: rewardsSession.earnTicket ?? null,
          redeemPoints,
          useCupDesign: Boolean(cupDesignInfo?.unlocked && cupDesignInfo?.design && useCupDesign),
        }
        : null,
    });
    if (checkoutSignatureRef.current !== signature) {
      checkoutSignatureRef.current = signature;
      checkoutKeyRef.current = crypto.randomUUID();
    }
    let rewards = null;
    if (rewardsSession && !rewardsSession.verified) {
      // Earn-only: the ticket carries its own one-time checkout key.
      rewards = { earnTicket: rewardsSession.earnTicket };
    } else if (rewardsSession) {
      // The same key is reused if this checkout is retried, so it can't count twice.
      rewards = {
        token: rewardsSession.token,
        requestKey: checkoutKeyRef.current,
        redeemPoints,
        useCupDesign: Boolean(cupDesignInfo?.unlocked && cupDesignInfo?.design && useCupDesign),
      };
    }
    try {
      const result = await placeOrder(cart, {
        source: "Kiosk", payment, rewards, idempotencyKey: checkoutKeyRef.current,
      });
      onResetAssistant?.();

      // Guest orders say "Guest". A rewards order shows the member's first name
      // (verified sign-ins only), or their masked email for an earn-only check-in
      // or an older account with no name.
      const customerName = result.rewards ? (result.rewards.firstName ?? result.rewards.maskedEmail) : "Guest";
      setConfirmation({
        ...result, items: cart, payment, payAtCounter: payment === "Cash", customerName, placedAt: Date.now(),
      });
      voice.announceAfterRender(`${t("Order placed.")} ${t("Your order number is")} ${result.number}.`);
      setShowReceipt(true);
      setCart([]);
      checkoutKeyRef.current = null;
      checkoutSignatureRef.current = null;
      setPaymentOpen(false);
      setReviewing(false);
      // The server ended the rewards sign-in with this order.
      if (rewards) clearRewards({ endOnServer: false });
    } catch (error) {
      if (rewards && error.status === 401) {
        clearRewards({ endOnServer: false });
        const message = t("Your rewards sign-in ended. Sign in again or place the order as a guest.");
        setSubmitError(message);
        voice.announce(message);
      } else {
        const message = `Order not submitted: ${t(error.message)}`;
        setSubmitError(message);
        voice.announce(message);
        if (rewards?.token && error.status === 400) {
          // Points may have changed; show the current balance.
          fetchRewardsAccount(rewards.token)
            .then(({ account }) => setRewardsSession((current) => current && { ...current, account }))
            .catch(() => {});
        }
      }
    } finally {
      setSubmitting(false);
    }
  }

  const rewardsOverlays = (
    <>
      {signInOpen && (
        <RewardsSignIn onSignedIn={handleSignedIn} onCancel={() => setSignInOpen(false)} t={t} />
      )}
      {verifyOpen && rewardsSession?.email && (
        <RewardsSignIn
          verifyEmail={rewardsSession.email}
          onSignedIn={handleSignedIn}
          onCancel={() => setVerifyOpen(false)}
          t={t}
        />
      )}
      {idleCountdown !== null && (
        <div ref={idleRef} className="overlay" role="alertdialog" aria-modal="true" aria-labelledby="rewards-idle-title">
          <div className="dialog rewards-dialog rewards-idle">
            <h2 id="rewards-idle-title">{t("Are you still there?")}</h2>
            <p aria-live="polite">
              {t("For your privacy, we'll sign you out of rewards in")} {idleCountdown} {t("seconds.")}
            </p>
            <div className="rewards-actions">
              <button type="button" className="btn btn-primary btn-lg" autoFocus onClick={() => setIdleCountdown(null)}>
                {t("I'm still here")}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
  // Returning customers can check in without email; new ones and redemptions need it.
  const canSignIn = Boolean(rewardsStatus?.rewardsAvailable &&
    (rewardsStatus?.emailAvailable || rewardsStatus?.checkInAvailable));
  // Earn-only customers can verify (by email code) to redeem points or design a cup.
  const onVerify = rewardsSession && !rewardsSession.verified && rewardsStatus?.emailAvailable
    ? () => setVerifyOpen(true)
    : null;

  function handleCupSaved(design) {
    setCupDesignInfo((current) => current && { ...current, design });
    setDesignerOpen(false);
    setRewardsNotice("Your cup design was saved.");
  }

  if (designerOpen && rewardsSession && cupDesignInfo?.unlocked) {
    return (
      <>
        {voiceControls}
        <CupDesigner
          token={rewardsSession.token}
          initialDesign={cupDesignInfo.design}
          onSaved={handleCupSaved}
          onCancel={() => setDesignerOpen(false)}
          onSessionEnded={() => clearRewards({ notice: "You were signed out of rewards.", endOnServer: false })}
          t={t}
        />
        {rewardsOverlays}
      </>
    );
  }

  if (reviewing) {
    return (
      <>
        {voiceControls}
        <OrderReview
          cart={cart}
          onChangeQuantity={changeQuantity}
          onRemove={removeFromCart}
          onBack={() => setReviewing(false)}
          onConfirm={() => {
            setSubmitError("");
            setPaymentOpen(true);
          }}
          submitting={submitting}
          submitError={paymentOpen ? "" : submitError}
          rewards={{
            account: rewardsSession?.account ?? null,
            verified: Boolean(rewardsSession?.verified),
            onVerify,
            redeemPoints,
            onChooseReward: setRedeemPoints,
            onSignIn: canSignIn ? () => setSignInOpen(true) : null,
            cupDesign: cupDesignInfo?.unlocked ? cupDesignInfo.design : null,
            useCupDesign,
            onToggleCupDesign: setUseCupDesign,
          }}
          t={t}
        />
        {paymentOpen && (
          <KioskPayment
            total={rewardsSession ? rewardsEstimate(cart, redeemPoints).total : orderTotals(cart).total}
            submitting={submitting}
            error={submitError}
            onPay={checkout}
            onClose={() => setPaymentOpen(false)}
            t={t}
          />
        )}
        {rewardsOverlays}
      </>
    );
  }

  if (quizOpen) {
    return (
      <>
        {voiceControls}
        <PreferenceQuiz
          menu={menu}
          imageForDrink={(drink) =>
            drinkImageUrl(drink)
          }
          onExit={exitQuiz}
          onChooseDrink={chooseRecommendation}
          t={t}
        />
        {rewardsOverlays}
      </>
    );
  }

  if (confirmation) {
    return (
      <>
        {voiceControls}
        <main className="kiosk kiosk-confirm">
          <div className="kiosk-confetti" aria-hidden="true">
            {Array.from({ length: 36 }, (_, index) => (
              <span
                key={index}
                style={{
                  "--confetti-left": `${(index * 37) % 100}%`,
                  "--confetti-delay": `${(index % 8) * 0.08}s`,
                }}
              />
            ))}
          </div>
          <h1>{t("Thank you!")}</h1>
          <p>{t("Your order number is")}</p>
          <p className="order-number" aria-live="polite">
            #{confirmation.number}
          </p>
          {confirmation.payAtCounter && (
            <p className="kiosk-pay-at-counter" role="status">
              {t("Please pay")} <strong>{money(confirmation.total)}</strong> {t("in cash at the counter.")}
            </p>
          )}
          <p>{t("We'll call your number when your drinks are ready.")}</p>
          {confirmation.rewards && (
            <section className="rewards-summary" aria-label={t("Your rewards")}>
              <BobaCupProgress points={confirmation.rewards.balance} progress={confirmation.rewards.progress} size={72} t={t} />
              <ul>
                <li>{t("Points earned")}: <strong>+{confirmation.rewards.pointsEarned}</strong></li>
                {confirmation.rewards.pointsRedeemed > 0 && (
                  <li>
                    {t("Points redeemed")}: <strong>−{confirmation.rewards.pointsRedeemed}</strong> (−{money(confirmation.rewards.discount)})
                  </li>
                )}
                <li>{t("New balance")}: <strong>{confirmation.rewards.balance} {t("points")}</strong></li>
              </ul>
            </section>
          )}
          {confirmation.cupDesign && (
            <section className="rewards-summary" aria-label={t("Your custom cup")}>
              <CupArt design={confirmation.cupDesign} width={72} label={describeDesign(confirmation.cupDesign, t)} />
              <p>{t("Your drinks will come in your custom cup!")}</p>
            </section>
          )}
          <button
            className="btn btn-primary btn-lg"
            onClick={resetKiosk}
          >
            {t("Start a new order")}
          </button>
          {showReceipt && <Receipt order={confirmation} onClose={() => setShowReceipt(false)} />}
          {rewardsOverlays}
        </main>
      </>
    );
  }

  return (
    <main className="kiosk">
      {voiceControls}
      <header className="kiosk-header">
        <h1>{SHOP_NAME}</h1>
        <p className="kiosk-tagline">{t("Self-service ordering")}</p>

        <div className="kiosk-language">
          <label className="kiosk-language-label" htmlFor="kiosk-language-select">
            <svg className="kiosk-language-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <circle cx="12" cy="12" r="9" />
              <ellipse cx="12" cy="12" rx="4" ry="9" />
              <path d="M3 12h18M5.2 7.5h13.6M5.2 16.5h13.6" />
            </svg>
            <span className="kiosk-language-label-text">{t("Language:")}</span>
          </label>

          <select
            id="kiosk-language-select"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
          >
            <option value="EN">{t("English")}</option>
            <option value="ES">{t("Español")}</option>
            <option value="FR">{t("Français")}</option>
            <option value="DE">{t("Deutsch")}</option>
            <option value="JA">{t("日本語")}</option>
            <option value="ZH">{t("中文")}</option>
          </select>
        </div>
      </header>

      {translationLoading && (
        <p className="muted small" role="status" aria-live="polite">
          {t("Translating...")}
        </p>
      )}

      {/* Welcome strip: greeting, weather tip, then a line with a link to the drink quiz. */}
      <div className="kiosk-welcome">
        <h2 className="kiosk-greeting">{t(greeting())}</h2>
        <WeatherBanner t={t} />
        <p className="kiosk-quiz-line">
          <span aria-hidden="true" className="kiosk-quiz-icon">🧋</span>
          {t("Not sure what to pick?")}{" "}
          <button
            ref={quizButtonRef}
            type="button"
            className="kiosk-quiz-link"
            disabled={loading || Boolean(menuError) || menu.length === 0}
            onClick={() => setQuizOpen(true)}
          >
            {t("Take the Drink Quiz")}
            <span aria-hidden="true" className="kiosk-quiz-arrow"> →</span>
          </button>
        </p>
      </div>
      {!loading && !menuError && menu.length === 0 && (
        <p className="muted" role="status">
          {t("No drinks are currently available for recommendations.")}
        </p>
      )}

      {/* Search and categories share one compact row (two slim rows on phones). */}
      <div className="kiosk-toolbar">
        <div className="kiosk-search">
          <label htmlFor="kiosk-drink-search" className="visually-hidden">{t("Search drinks")}</label>

          <div className="kiosk-search-controls">
            <svg className="search-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>
            <input
              id="kiosk-drink-search"
              type="search"
              placeholder={t("Search for Taro, Mango, Milk Tea...")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />

            {search && (
              <button
                type="button"
                className="btn"
                onClick={() => setSearch("")}
              >
                {t("Clear")}
              </button>
            )}
          </div>
        </div>

        <nav className="category-tabs" aria-label={t("Menu categories")} ref={categoryTabsRef}>
          {tabs.map((c) => (
            <button
              key={c}
              className={`tab ${c === activeTab ? "tab-active" : ""}`}
              aria-pressed={c === activeTab}
              onClick={() => setCategory(c)}
            >
              {t(c)}
            </button>
          ))}
        </nav>
      </div>

      {searchTerm && (
        <p className="muted kiosk-search-count" role="status">
          {filteredMenu.length} {t(filteredMenu.length === 1 ? "drink" : "drinks")} {t("found")}
        </p>
      )}
      {loading && <p role="status">{t("Loading menu...")}</p>}
      {menuError && <p role="alert">{menuError}</p>}

      <div className="kiosk-body">
        <section
          className="menu-grid"
          aria-label={searchTerm ? t("Drink search results") : `${t(activeTab)} ${t("drinks")}`}
        >
          {showingFeatured && (
            <FeaturedDrinks
              staffPicks={featured.staffPicks}
              favorites={featured.favorites}
              imageForDrink={drinkImageUrl}
              onChooseDrink={openCustomization}
              t={t}
            />
          )}

          {!showingFeatured && filteredMenu.map((drink) => {
            const imagePath = drinkImageUrl(drink);

            return (
              <div key={drink.id} className="drink-card-wrapper">
                <button
                  type="button"
                  className="drink-card"
                  onClick={() => openCustomization(drink)}
                >
                  <div className="drink-image-container">
                    {imagePath ? (
                      <img
                        src={imagePath}
                        alt={t(drink.name)}
                        className="drink-image"
                        loading="lazy"
                      />
                    ) : (
                      <div className="drink-image-placeholder" aria-hidden="true">
                        🧋
                      </div>
                    )}
                  </div>

                  <div className="drink-card-info">
                    <span className="drink-name">{t(drink.name)}</span>
                    <span className="drink-price">{money(drink.price)}</span>
                  </div>
                </button>
              </div>
            );
          })}

          {!showingFeatured && filteredMenu.length === 0 && (
            <p className="kiosk-no-results">
              {t("No drinks found. Try another search or clear your search.")}
            </p>
          )}

        </section>

        {/* Right column: the rewards box, with the order panel below it. */}
        <div className="kiosk-side" ref={sideRef}>
          <RewardsPanel
            status={rewardsStatus}
            account={rewardsSession?.account ?? null}
            verified={Boolean(rewardsSession?.verified)}
            onVerify={onVerify}
            onSignIn={() => setSignInOpen(true)}
            onSignOut={() => clearRewards()}
            cupDesign={cupDesignInfo}
            pendingPoints={pendingPoints}
            onDesignCup={() => {
              setRewardsNotice("");
              setDesignerOpen(true);
            }}
            t={t}
          />
          {rewardsNotice && (
            <p className="muted small" role="status">{t(rewardsNotice)}</p>
          )}
          <aside className="cart" aria-label={t("Your order")}>
            <h2 ref={cartHeadingRef} tabIndex={-1}>{t("Your Order")}</h2>
            {cart.length === 0 ? (
              <p className="muted">{t("No drinks yet.")}</p>
            ) : (
              <ul className="cart-list" ref={cartListRef}>
                {cart.map((item) => (
                  <li key={item.cartId} className="cart-item kiosk-cart-item">
                    <strong className="kiosk-cart-item-name">{t(item.name)}</strong>
                    <span className="kiosk-cart-item-price">{money(itemPrice(item))}</span>
                    <div className="muted small kiosk-cart-item-summary">{itemSummary(item, t)}</div>
                    {/* Compact − / + (plain symbols, not full buttons). */}
                    <div className="cart-qty" role="group" aria-label={`${t("Quantity of")} ${t(item.name)}`}>
                      <button
                        type="button"
                        className="cart-qty-step"
                        onClick={() => changeQuantity(item.cartId, item.quantity - 1)}
                        disabled={item.quantity <= 1}
                        aria-label={`${t("Decrease quantity of")} ${t(item.name)}`}
                      >
                        −
                      </button>
                      <span className="cart-qty-value">{item.quantity}</span>
                      <button
                        type="button"
                        className="cart-qty-step"
                        onClick={() => changeQuantity(item.cartId, item.quantity + 1)}
                        disabled={item.quantity >= 100}
                        aria-label={`${t("Increase quantity of")} ${t(item.name)}`}
                      >
                        +
                      </button>
                    </div>
                    <div className="kiosk-cart-item-actions">
                      <span className="cart-item-links">
                        <button
                          className="btn-link"
                          onClick={() => editLine(item)}
                          aria-label={`${t("Edit")} ${t(item.name)}`}
                        >
                          {t("Edit")}
                        </button>
                        <button
                          className="btn-link"
                          onClick={() => removeFromCart(item.cartId)}
                          aria-label={`${t("Remove")} ${t(item.name)}`}
                        >
                          {t("Remove")}
                        </button>
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {/* Totals and Review Order stay at the bottom while the drink list scrolls (desktop). */}
            <div className="cart-footer">
              <div className="cart-lines">
                <div><span>{t("Subtotal")}</span><span>{money(subtotal)}</span></div>
                <div><span>{t("Tax")}</span><span>{money(tax)}</span></div>
              </div>
              <div className="cart-total">
                <span>
                  {t("Total")}
                  {drinkCount > 0 && (
                    <span className="cart-total-count"> ({drinkCount} {t(drinkCount === 1 ? "item" : "items")})</span>
                  )}
                </span>
                <span>{money(total)}</span>
              </div>
              {cart.length > 0 && (
                <button
                  type="button"
                  className="btn btn-block"
                  disabled={submitting}
                  onClick={confirmClearOrder}
                >
                  {t("Clear Order")}
                </button>
              )}
              <button className="btn btn-primary btn-lg" disabled={cart.length === 0} onClick={reviewOrder}>
                {t("Review Order")}
              </button>
            </div>
          </aside>
        </div>
      </div>

      {/* Quick full-screen confirmation after adding a drink; it fades away on its
          own and doesn't block taps (the voice assistant announces the add separately). */}
      {addedToast && (
        <AddedToBag key={addedToast} text={t("Added to bag!")} />
      )}

      {/* Phones and tablets only (see CSS): the order panel is at the bottom of
          the page there, so this bar keeps the order one tap away. */}
      {cart.length > 0 && (
        <div className="kiosk-order-bar">
          <button type="button" className="kiosk-order-bar-view" onClick={showCart}>
            <span>{t("Your Order")} ({drinkCount})</span>
            <strong>{money(total)}</strong>
          </button>
          <button type="button" className="btn btn-primary" onClick={reviewOrder}>
            {t("Review Order")}
          </button>
        </div>
      )}

      {customizing && (
        <CustomizeDialog
          key={editingLine?.cartId ?? customizing.id}
          drink={customizing}
          editItem={editingLine}
          onAdd={addToCart}
          onCancel={cancelCustomization}
          onVoiceAnnounce={voice.announce}
          initialSugar={quizCustomization?.initialSugar}
          initialToppings={quizCustomization?.initialToppings}
          t={t}
        />
      )}
      {rewardsOverlays}
    </main>
  );
}
