import { ArrowLeft, ChevronDown, Lock, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { COOKIE_POLICY_PATH } from '../../config/consent.ts';
import { useConsent } from '../../context/ConsentContext.tsx';
import { COOKIE_CATEGORIES, type CookieCategory } from '../../data/cookieCatalog.ts';
import { ALL_OFF, ALL_ON, type ConsentChoices, type OptionalConsentCategory } from '../../utils/consent.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';

// The preferences panel: one switch per optional category, each explained, with what it stores. Opened from
// the banner or from "Cookie Preferences" in the footer. Nothing is on unless the visitor turned it on
// (docs/COOKIE_CONSENT.md). A native <dialog>: focus stays inside while it is open, Escape closes it.
export default function CookiePreferences() {
  const { consent, choices, preferencesOpen, closePreferences, save } = useConsent();
  const ref = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<ConsentChoices>(choices);

  // Each time it opens, it starts from what is saved.
  useEffect(() => {
    if (preferencesOpen) setDraft(choices);
  }, [preferencesOpen, choices]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (preferencesOpen && !dialog.open) dialog.showModal();
    if (!preferencesOpen && dialog.open) dialog.close();
  }, [preferencesOpen]);

  const toggle = (category: OptionalConsentCategory) => setDraft((d) => ({ ...d, [category]: !d[category] }));
  // Without a decision yet, closing goes back to the banner; with one, it keeps the saved choices.
  const backLabel = consent ? 'Cancel' : 'Back';

  return (
    <dialog
      ref={ref}
      className="cookie-prefs"
      aria-labelledby="cookie-prefs-title"
      aria-describedby="cookie-prefs-intro"
      onCancel={(e) => {
        e.preventDefault();
        closePreferences();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) closePreferences();
      }}
    >
      <div className="cookie-prefs__box">
        <header className="cookie-prefs__head">
          <span className="cookie-prefs__icon" aria-hidden="true">
            <SlidersHorizontal size={20} />
          </span>
          <div>
            <h2 id="cookie-prefs-title">Cookie Preferences</h2>
            <p id="cookie-prefs-intro">
              Choose what ShopSphere may store on this device. Necessary cookies are always on; everything else is
              off unless you turn it on. See the <Link to={COOKIE_POLICY_PATH} onClick={closePreferences}>Cookie Policy</Link> for every
              cookie we use.
            </p>
          </div>
          <button type="button" className="cookie-prefs__close" onClick={closePreferences} aria-label="Close cookie preferences">
            <X size={20} />
          </button>
        </header>

        <div className="cookie-prefs__body">
          {COOKIE_CATEGORIES.map((category) => (
            <CategoryRow
              key={category.id}
              category={category}
              on={category.id === 'necessary' || draft[category.id]}
              onToggle={category.id === 'necessary' ? undefined : () => toggle(category.id as OptionalConsentCategory)}
            />
          ))}
          {consent && (
            <p className="cookie-prefs__saved">
              Your current choice was saved on {formatDateTime(consent.consentTimestamp)} (policy version {consent.consentVersion}).
            </p>
          )}
        </div>

        <footer className="cookie-prefs__actions">
          <button type="button" className="btn btn--ghost cookie-prefs__back" onClick={closePreferences}>
            {!consent && <ArrowLeft size={16} />}
            {backLabel}
          </button>
          <span className="cookie-prefs__spacer" />
          <button type="button" className="btn btn--outline" onClick={() => save(ALL_OFF)}>
            Reject Optional
          </button>
          <button type="button" className="btn btn--outline" onClick={() => save(ALL_ON)}>
            Accept All
          </button>
          <button type="button" className="btn btn--primary" onClick={() => save(draft)}>
            Save My Preferences
          </button>
        </footer>
      </div>
    </dialog>
  );
}

function CategoryRow({ category, on, onToggle }: { category: CookieCategory; on: boolean; onToggle?: () => void }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <section className="cookie-cat" aria-labelledby={`${id}-title`}>
      <div className="cookie-cat__head">
        <div className="cookie-cat__text">
          <h3 id={`${id}-title`}>{category.title}</h3>
          <p id={`${id}-text`}>{category.summary}</p>
        </div>
        {onToggle ? (
          <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-labelledby={`${id}-title`}
            aria-describedby={`${id}-text`}
            className="cookie-switch"
            onClick={onToggle}
          >
            <span className="cookie-switch__thumb" />
            <span className="cookie-switch__label">{on ? 'On' : 'Off'}</span>
          </button>
        ) : (
          <span className="cookie-cat__always">
            <Lock size={13} aria-hidden="true" /> Always Active
          </span>
        )}
      </div>
      <button type="button" className="cookie-cat__more" aria-expanded={open} aria-controls={`${id}-items`} onClick={() => setOpen((o) => !o)}>
        {category.items.length ? `What it stores (${category.items.length})` : 'What it stores'}
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {open && (
        <div id={`${id}-items`} className="cookie-cat__items">
          {category.items.length ? (
            <ul>
              {category.items.map((item) => (
                <li key={item.name}>
                  <code>{item.name}</code>
                  <span className="cookie-cat__kind">
                    {item.kind} · {item.duration}
                  </span>
                  <span>{item.purpose}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p>Nothing today.</p>
          )}
          <p className="cookie-cat__off">
            <strong>When off:</strong> {category.whenOff}
          </p>
        </div>
      )}
    </section>
  );
}
