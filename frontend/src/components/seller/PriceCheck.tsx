import type { PriceAnalysis, PriceAnalyzeRequest } from '@shopsphere/shared';
import { AlertTriangle, CheckCircle2, Info, Loader2, ShieldAlert } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { priceAnomalyApi } from '../../api/priceAnomalyApi.ts';
import { formatPrice } from '../../utils/format.js';

// Seller product form: the price is checked against similar products as the seller types (docs/PRICE_ANOMALY.md).
// The check never changes the price and never blocks saving; an unusual price asks for a short explanation, which only
// admins read. Only aggregate prices are shown, never another seller's listing.

interface PriceCheckProps {
  title: string;
  category: string;
  brand: { id: string | null; name: string };
  price: string;
  oldPrice: string;
  highlights: string[];
  productId?: string;
  explanation: string;
  onExplanation: (text: string) => void;
  disabled?: boolean;
}

const DELAY_MS = 700;

export default function PriceCheck({ title, category, brand, price, oldPrice, highlights, productId, explanation, onExplanation, disabled }: PriceCheckProps) {
  const [analysis, setAnalysis] = useState<PriceAnalysis | null>(null);
  const [checking, setChecking] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const boxId = useId();

  const amount = Number(price);
  const regular = oldPrice ? Number(oldPrice) : null;
  const ready = title.trim().length >= 3 && Boolean(category) && Number.isFinite(amount) && amount > 0;
  const highlightKey = highlights.map((h) => h.trim()).filter(Boolean).join('\n');

  useEffect(() => {
    if (!ready) {
      setAnalysis(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setChecking(true);
      const body: PriceAnalyzeRequest = {
        title: title.trim(),
        category,
        ...(brand.id ? { brandId: brand.id } : brand.name ? { brand: brand.name } : {}),
        price: amount,
        oldPrice: regular && Number.isFinite(regular) && regular > amount ? regular : null,
        highlights: highlightKey ? highlightKey.split('\n').slice(0, 8) : [],
        ...(productId && { productId }),
      };
      priceAnomalyApi
        .analyze(body, controller.signal)
        .then((res) => {
          setAnalysis(res.analysis);
          setUnavailable(false);
        })
        .catch(() => {
          if (!controller.signal.aborted) setUnavailable(true);
        })
        .finally(() => {
          if (!controller.signal.aborted) setChecking(false);
        });
    }, DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [ready, title, category, brand.id, brand.name, amount, regular, highlightKey, productId]);

  if (!ready) return null;
  if (checking && !analysis) {
    return (
      <p className="price-check price-check--muted" aria-live="polite">
        <Loader2 size={15} className="spin" aria-hidden="true" /> Checking the price against similar products…
      </p>
    );
  }
  if (unavailable && !analysis) {
    return <p className="price-check price-check--muted">The price check is unavailable right now. You can still save.</p>;
  }
  if (!analysis) return null;

  const level = analysis.riskLevel;
  const tone = level === 'NORMAL' ? 'ok' : level === 'LOW' ? 'info' : level === 'MEDIUM' ? 'warn' : 'serious';
  const Icon = tone === 'ok' ? CheckCircle2 : tone === 'info' ? Info : tone === 'warn' ? AlertTriangle : ShieldAlert;
  const range = analysis.typicalRange;
  const details = analysis.reasons.filter((r) => !r.startsWith('Compared with'));

  return (
    <div className={`price-check is-${tone} ${checking ? 'is-updating' : ''}`} aria-live="polite">
      <div className="price-check__head">
        <Icon size={17} aria-hidden="true" />
        <div>
          <p className="price-check__message">{analysis.message}</p>
          {range && level === 'NORMAL' && (
            <p className="price-check__range">
              Similar products: {range.low === range.high ? formatPrice(range.low) : `${formatPrice(range.low)} – ${formatPrice(range.high)}`}
            </p>
          )}
        </div>
        {checking && <Loader2 size={14} className="spin price-check__spinner" aria-label="Updating" />}
      </div>

      {level !== 'NORMAL' && details.length > 0 && (
        <ul className="price-check__reasons">
          {details.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}

      {analysis.status === 'PENDING_PRICE_REVIEW' && <p className="price-check__note">If you save this price, an admin will check the listing before it goes live.</p>}
      {analysis.status === 'FLAGGED' && <p className="price-check__note">If you save this price without an explanation, the listing waits for a check before it goes live.</p>}

      {analysis.explanationRecommended && (
        <label className="price-check__explain" htmlFor={boxId}>
          <span>Why is the price {analysis.anomalyType === 'UNUSUALLY_HIGH_PRICE' ? 'higher' : analysis.anomalyType === 'UNUSUALLY_LOW_PRICE' ? 'lower' : 'different'}? (optional, only our team sees it)</span>
          <textarea
            id={boxId}
            rows={2}
            maxLength={1000}
            value={explanation}
            onChange={(e) => onExplanation(e.target.value)}
            placeholder="e.g. Clearance sale of last year's model, bundle with accessories, imported edition…"
            disabled={disabled}
          />
        </label>
      )}
    </div>
  );
}
