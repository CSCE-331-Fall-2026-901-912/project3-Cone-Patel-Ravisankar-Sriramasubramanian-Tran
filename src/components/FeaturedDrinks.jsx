import { money } from "../data/store.js";
import "./FeaturedDrinks.css";

/**
 * Curated front page of the kiosk: staff picks and customer favorites. Tapping a
 * card opens the same customize dialog as the menu grid.
 * @param {object} props
 * @param {{ drink: object, blurb: string }[]} props.staffPicks
 * @param {{ drink: object, rank: number }[]} props.favorites Best sellers, with their sales rank.
 * @param {(drink: object) => string|null} props.imageForDrink
 * @param {(drink: object) => void} props.onChooseDrink
 * @param {(text: string) => string} [props.t] Kiosk translator.
 */
export default function FeaturedDrinks({ staffPicks, favorites, imageForDrink, onChooseDrink, t = (text) => text }) {
  if (staffPicks.length === 0 && favorites.length === 0) return null;

  return (
    <div className="featured">
      {staffPicks.length > 0 && (
        <FeaturedRow
          id="featured-staff-picks"
          title={t("Staff Picks")}
          subtitle={t("Hand-picked by our team")}
          entries={staffPicks.map(({ drink, blurb }) => ({ drink, note: t(blurb), badge: null }))}
          imageForDrink={imageForDrink}
          onChooseDrink={onChooseDrink}
          t={t}
        />
      )}
      {favorites.length > 0 && (
        <FeaturedRow
          id="featured-favorites"
          title={t("Customer Favorites")}
          subtitle={t("What everyone keeps ordering")}
          entries={favorites.map(({ drink, rank }) => ({ drink, note: null, badge: `#${rank}` }))}
          imageForDrink={imageForDrink}
          onChooseDrink={onChooseDrink}
          t={t}
        />
      )}
    </div>
  );
}

function FeaturedRow({ id, title, subtitle, entries, imageForDrink, onChooseDrink, t }) {
  return (
    <section className="featured-row" aria-labelledby={id}>
      <div className="featured-head">
        <h2 id={id}>{title}</h2>
        <p className="muted small">{subtitle}</p>
      </div>
      <ul className="featured-list">
        {entries.map(({ drink, note, badge }) => {
          const image = imageForDrink(drink);
          return (
            <li key={drink.id}>
              <button
                type="button"
                className="featured-card"
                onClick={() => onChooseDrink(drink)}
                aria-label={`${t(drink.name)}, ${money(drink.price)}${badge ? `, ${t("Customer Favorites")} ${badge}` : ""}`}
              >
                {badge && <span className="featured-badge" aria-hidden="true">{badge}</span>}
                <span className="featured-image">
                  {image ? <img src={image} alt="" loading="lazy" /> : <span aria-hidden="true">🧋</span>}
                </span>
                <span className="featured-name">{t(drink.name)}</span>
                {note && <span className="featured-note">{note}</span>}
                <span className="featured-price">{money(drink.price)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}