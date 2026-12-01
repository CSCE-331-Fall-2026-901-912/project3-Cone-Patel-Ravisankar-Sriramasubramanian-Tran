import { useEffect, useMemo, useRef, useState } from "react";
import { money } from "../data/store.js";
import { SUGAR_LEVELS, TOPPINGS, sortCategories } from "../data/menu.js";
import {
  getAvailableFlavorPreferences,
  rankDrinks,
} from "../data/drinkRecommendations.js";
import "./PreferenceQuiz.css";

const QUESTION_COUNT = 4;

function createEmptyAnswers() {
  return {
    category: "",
    sweetness: "",
    flavor: "",
    toppings: null,
  };
}

/**
 * Four-question kiosk quiz (category, sweetness, flavor, toppings) that
 * recommends up to three available drinks (see drinkRecommendations.js).
 * @param {object} props
 * @param {import("../data/api.js").MenuItem[]} props.menu
 * @param {(drink: object) => string|null} props.imageForDrink
 * @param {() => void} props.onExit
 * @param {(drink: object, answers: object) => void} props.onChooseDrink Opens the
 *   customize dialog with the chosen sweetness and toppings preselected.
 * @param {(text: string) => string} [props.t] Kiosk translator.
 */
export default function PreferenceQuiz({
  menu,
  imageForDrink,
  onExit,
  onChooseDrink,
  t = (text) => text,
}) {
  const [questionIndex, setQuestionIndex] = useState(0);
  const [answers, setAnswers] = useState(createEmptyAnswers);
  const [showResults, setShowResults] = useState(false);
  const headingRef = useRef(null);

  const availableMenu = menu.filter((drink) => drink.active);
  const categories = sortCategories(new Set(availableMenu.map((drink) => drink.category)));
  const flavors = getAvailableFlavorPreferences(menu);
  const recommendations = useMemo(
    () => rankDrinks(menu, answers),
    [menu, answers]
  );
  const hasPersonalizedMatches = recommendations.some(({ score }) => score > 0);

  useEffect(() => {
    headingRef.current?.focus();
  }, [questionIndex, showResults]);

  function updateAnswer(field, value) {
    setAnswers((current) => ({ ...current, [field]: value }));
  }

  function toggleTopping(name) {
    setAnswers((current) => {
      const selected = current.toppings ?? [];
      const toppings = selected.includes(name)
        ? selected.filter((item) => item !== name)
        : [...selected, name];

      return { ...current, toppings };
    });
  }

  function goBack() {
    if (showResults) {
      setShowResults(false);
      setQuestionIndex(QUESTION_COUNT - 1);
      return;
    }

    setQuestionIndex((current) => Math.max(0, current - 1));
  }

  function goNext() {
    if (questionIndex === QUESTION_COUNT - 1) {
      setShowResults(true);
      return;
    }

    setQuestionIndex((current) => current + 1);
  }

  function retakeQuiz() {
    setAnswers(createEmptyAnswers());
    setQuestionIndex(0);
    setShowResults(false);
  }

  const progressValue = showResults ? QUESTION_COUNT : questionIndex + 1;
  const questionTitle = [
    "Which drink category sounds good?",
    "How sweet do you like your drink?",
    "Which named flavor sounds good?",
    "Which toppings would you like?",
  ][questionIndex];

  const reasonTexts = (recommendation) => {
    const reasons = [];
    if (recommendation.matchedCategory) reasons.push(t("Matches your category preference."));
    if (recommendation.matchedFlavor) reasons.push(t("Matches your flavor preference."));
    if (reasons.length === 0) {
      reasons.push(t("Available menu suggestion; customize it to your taste."));
    }
    return reasons;
  };

  return (
    <main className="kiosk preference-quiz">
      <header className="kiosk-header">
        <h1 ref={headingRef} tabIndex={-1}>
          {showResults ? t("Your drink recommendations") : t("Find Your Perfect Drink")}
        </h1>
        <p>{t("Answer four quick questions. You can change these choices later.")}</p>
      </header>

      <div className="preference-quiz-content">
        <div
          className="preference-quiz-progress"
          role="progressbar"
          aria-label={t("Quiz progress")}
          aria-valuemin={0}
          aria-valuemax={QUESTION_COUNT}
          aria-valuenow={progressValue}
        >
          <span style={{ width: `${(progressValue / QUESTION_COUNT) * 100}%` }} />
        </div>
        <p className="preference-quiz-step" aria-live="polite">
          {showResults
            ? t("Your drink recommendations")
            : `${t("Question")} ${questionIndex + 1} ${t("of")} ${QUESTION_COUNT}`}
        </p>

        {showResults ? (
          <section aria-labelledby="preference-results-title">
            <h2 id="preference-results-title" className="preference-quiz-question">
              {t("Top recommendations")}
            </h2>
            <p className="preference-quiz-status" role="status" aria-live="polite">
              {hasPersonalizedMatches
                ? t("These suggestions match your category or flavor selections.")
                : t("These are available suggestions, not personalized matches.")}
            </p>

            {recommendations.length === 0 ? (
              <p className="preference-quiz-empty" role="status">
                {t("There are no available drinks to recommend right now.")}
              </p>
            ) : (
              <ol className="preference-recommendations">
                {recommendations.map((recommendation, index) => {
                  const drink = recommendation.drink;
                  const imagePath = imageForDrink(drink);

                  return (
                    <li key={drink.id}>
                      <article className="preference-recommendation">
                        <span className="preference-recommendation-rank">
                          {t("Recommendation")} {index + 1}
                        </span>
                        {imagePath ? (
                          <img
                            src={imagePath}
                            alt={t(drink.name)}
                            className="preference-recommendation-image"
                          />
                        ) : (
                          <div className="preference-recommendation-placeholder" aria-hidden="true">
                            🧋
                          </div>
                        )}
                        <h3>{t(drink.name)}</h3>
                        <p className="preference-recommendation-price">{money(drink.price)}</p>
                        <ul className="preference-recommendation-reasons">
                          {reasonTexts(recommendation).map((reason) => (
                            <li key={reason}>{reason}</li>
                          ))}
                        </ul>
                        <button
                          type="button"
                          className="btn btn-primary preference-recommendation-button"
                          onClick={() => onChooseDrink(drink, answers)}
                        >
                          {t("Customize this drink")}
                        </button>
                      </article>
                    </li>
                  );
                })}
              </ol>
            )}

            <div className="preference-quiz-actions">
              <button type="button" className="btn" onClick={goBack}>
                {t("Back")}
              </button>
              <button type="button" className="btn" onClick={retakeQuiz}>
                {t("Retake Quiz")}
              </button>
              <button type="button" className="btn preference-quiz-exit" onClick={onExit}>
                {t("Exit")}
              </button>
            </div>
          </section>
        ) : (
          <section aria-labelledby="preference-question-title">
            <h2
              id="preference-question-title"
              className="preference-quiz-question"
            >
              {t(questionTitle)}
            </h2>

            {questionIndex === 0 && (
              <fieldset className="preference-quiz-options">
                <legend className="sr-only">{t(questionTitle)}</legend>
                {[
                  { value: "", label: "No preference" },
                  ...categories.map((category) => ({ value: category, label: category })),
                ].map((option) => (
                  <label
                    key={option.value || "no-preference"}
                    className={`preference-quiz-option ${answers.category === option.value ? "selected" : ""}`}
                  >
                    <input
                      type="radio"
                      name="quiz-category"
                      value={option.value}
                      checked={answers.category === option.value}
                      onChange={() => updateAnswer("category", option.value)}
                    />
                    <span>{t(option.label)}</span>
                  </label>
                ))}
              </fieldset>
            )}

            {questionIndex === 1 && (
              <fieldset className="preference-quiz-options">
                <legend className="sr-only">{t(questionTitle)}</legend>
                {[
                  { value: "", label: "No preference" },
                  ...SUGAR_LEVELS.map((level) => ({ value: level, label: level })),
                ].map((option) => (
                  <label
                    key={option.value || "no-preference"}
                    className={`preference-quiz-option ${answers.sweetness === option.value ? "selected" : ""}`}
                  >
                    <input
                      type="radio"
                      name="quiz-sweetness"
                      value={option.value}
                      checked={answers.sweetness === option.value}
                      onChange={() => updateAnswer("sweetness", option.value)}
                    />
                    <span>{t(option.label)}</span>
                  </label>
                ))}
              </fieldset>
            )}

            {questionIndex === 2 && (
              <fieldset className="preference-quiz-options">
                <legend className="sr-only">{t(questionTitle)}</legend>
                {[
                  { id: "", label: "No preference" },
                  ...flavors,
                ].map((option) => (
                  <label
                    key={option.id || "no-preference"}
                    className={`preference-quiz-option ${answers.flavor === option.id ? "selected" : ""}`}
                  >
                    <input
                      type="radio"
                      name="quiz-flavor"
                      value={option.id}
                      checked={answers.flavor === option.id}
                      onChange={() => updateAnswer("flavor", option.id)}
                    />
                    <span>{t(option.label)}</span>
                  </label>
                ))}
              </fieldset>
            )}

            {questionIndex === 3 && (
              <fieldset className="preference-quiz-options">
                <legend className="sr-only">{t(questionTitle)}</legend>
                <label
                  className={`preference-quiz-option ${answers.toppings === null ? "selected" : ""}`}
                >
                  <input
                    type="radio"
                    name="quiz-toppings-mode"
                    checked={answers.toppings === null}
                    onChange={() => updateAnswer("toppings", null)}
                  />
                  <span>{t("No preference")}</span>
                </label>
                <label
                  className={`preference-quiz-option ${Array.isArray(answers.toppings) && answers.toppings.length === 0 ? "selected" : ""}`}
                >
                  <input
                    type="radio"
                    name="quiz-toppings-mode"
                    checked={Array.isArray(answers.toppings) && answers.toppings.length === 0}
                    onChange={() => updateAnswer("toppings", [])}
                  />
                  <span>{t("No toppings")}</span>
                </label>
                {TOPPINGS.map((topping) => (
                  <label
                    key={topping.name}
                    className={`preference-quiz-option ${answers.toppings?.includes(topping.name) ? "selected" : ""}`}
                  >
                    <input
                      type="checkbox"
                      checked={answers.toppings?.includes(topping.name) ?? false}
                      onChange={() => toggleTopping(topping.name)}
                    />
                    <span>{t(topping.name)}</span>
                  </label>
                ))}
              </fieldset>
            )}

            <div className="preference-quiz-actions">
              <button
                type="button"
                className="btn"
                onClick={goBack}
                disabled={questionIndex === 0}
              >
                {t("Back")}
              </button>
              <button type="button" className="btn btn-primary" onClick={goNext}>
                {t("Next")}
              </button>
              <button type="button" className="btn preference-quiz-exit" onClick={onExit}>
                {t("Exit")}
              </button>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
