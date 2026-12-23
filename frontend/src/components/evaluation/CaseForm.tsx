import type { EvaluationCase, EvaluationCaseRequest, EvaluationPriority, Product, RelevanceGrade } from '@shopsphere/shared';
import { Plus, Search, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../../api/client.ts';
import { useCategories } from '../../context/CategoryContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import { optionLabel } from '../../utils/categories.ts';
import { formatPrice } from '../../utils/format.js';

// Make or edit an evaluation case (docs/ASSISTANT_EVALUATION.md): the query, the products that should come back with
// their relevance grade (picked from the real catalogue), and what a fitting product looks like.

const GRADES: { value: RelevanceGrade; label: string }[] = [
  { value: 3, label: '3 · Highly relevant' },
  { value: 2, label: '2 · Relevant' },
  { value: 1, label: '1 · Slightly relevant' },
];

interface Picked {
  productId: string;
  grade: RelevanceGrade;
  title: string;
  listed: boolean;
}

const splitList = (text: string) => [...new Set(text.split(',').map((t) => t.trim()).filter(Boolean))];

/** Finds products by name in the catalogue and adds them with a grade. */
function ProductPicker({ picked, onAdd }: { picked: Picked[]; onAdd: (p: Product) => void }) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Product[]>([]);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (query.trim().length < 2) {
      setFound([]);
      return;
    }
    const controller = new AbortController();
    const t = setTimeout(() => {
      setLoading(true);
      api
        .getProducts({ search: query.trim(), limit: 8 })
        .then((res) => !controller.signal.aborted && setFound(res.products))
        .catch(() => !controller.signal.aborted && setFound([]))
        .finally(() => !controller.signal.aborted && setLoading(false));
    }, 300);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [query]);
  const chosen = new Set(picked.map((p) => p.productId));
  return (
    <div className="ev-picker">
      <label className="ev-picker__search">
        <Search size={15} aria-hidden="true" />
        <span className="sr-only">Find a product to add</span>
        <input type="search" placeholder="Find a product by name to add…" value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      {query.trim().length >= 2 && (
        <ul className="ev-picker__list" aria-live="polite">
          {loading && <li className="ev-picker__note">Searching…</li>}
          {!loading && found.length === 0 && <li className="ev-picker__note">No products match.</li>}
          {found.map((p) => (
            <li key={p.id}>
              <button type="button" disabled={chosen.has(p.id)} onClick={() => onAdd(p)}>
                <img src={p.image} alt="" width={32} height={32} loading="lazy" />
                <span>
                  <strong>{p.title}</strong>
                  <small>
                    {p.brand} · {formatPrice(p.price)}
                  </small>
                </span>
                {chosen.has(p.id) ? <small>Added</small> : <Plus size={15} aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface CaseFormProps {
  datasetId: string;
  initial: EvaluationCase | null;
  onCancel: () => void;
  onSave: (body: EvaluationCaseRequest) => Promise<void>;
}

export default function CaseForm({ datasetId, initial, onCancel, onSave }: CaseFormProps) {
  const { categories } = useCategories();
  const [query, setQuery] = useState(initial?.query ?? '');
  const [queryCategory, setQueryCategory] = useState(initial?.queryCategory ?? 'general');
  const [picked, setPicked] = useState<Picked[]>(
    initial?.expectedProducts.map((p) => ({ productId: p.productId, grade: p.grade, title: p.title ?? '(deleted product)', listed: p.listed ?? false })) ?? [],
  );
  const [expectedCategories, setExpectedCategories] = useState<string[]>(initial?.expectedCategories ?? []);
  const [attributes, setAttributes] = useState(initial?.expectedAttributes.join(', ') ?? '');
  const [intent, setIntent] = useState(initial?.expectedIntent ?? '');
  const [maxPrice, setMaxPrice] = useState(initial?.maxPrice?.toString() ?? '');
  const [minRelevance, setMinRelevance] = useState(String(initial?.minRelevance ?? 0.5));
  const [judgeByMetadata, setJudgeByMetadata] = useState(initial?.judgeByMetadata ?? false);
  const [priority, setPriority] = useState<EvaluationPriority>(initial?.priority ?? 'medium');
  const [active, setActive] = useState(initial?.active ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => first.current?.focus(), []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const attrs = splitList(attributes);
    const cap = maxPrice.trim() === '' ? null : Number(maxPrice);
    const threshold = Number(minRelevance);
    const problems: Record<string, string> = {};
    if (query.trim().length < 2) problems.query = 'Type a query of at least 2 characters';
    if (cap !== null && (!Number.isFinite(cap) || cap < 0)) problems.maxPrice = 'A price of 0 or more';
    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) problems.minRelevance = 'A number from 0 to 1';
    if (!picked.length && !expectedCategories.length && !attrs.length && cap === null) problems.expectedProducts = 'Add expected products, or categories, attributes or a price cap to judge the results by';
    setFields(problems);
    if (Object.keys(problems).length) return;
    setSaving(true);
    setError('');
    try {
      await onSave({
        datasetId,
        query: query.trim(),
        queryCategory: queryCategory.trim() || 'general',
        expectedProducts: picked.map((p) => ({ productId: p.productId, grade: p.grade })),
        expectedCategories,
        expectedAttributes: attrs,
        expectedIntent: intent.trim(),
        maxPrice: cap,
        minRelevance: threshold,
        judgeByMetadata,
        priority,
        active,
      });
    } catch (err) {
      const { message, fields: serverFields } = readApiError(err);
      setError(message);
      setFields(serverFields as Record<string, string>);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="ev-form" onSubmit={submit} noValidate>
      <header className="ev-form__head">
        <h3>{initial ? `Edit ${initial.caseId}` : 'New test case'}</h3>
        <button type="button" className="ev-icon-btn" onClick={onCancel} aria-label="Close">
          <X size={18} />
        </button>
      </header>
      {error && (
        <p className="ev-form__error" role="alert">
          {error}
        </p>
      )}

      <div className="ev-form__grid">
        <label className="ev-field ev-field--wide">
          <span>Search query</span>
          <input ref={first} value={query} maxLength={200} onChange={(e) => setQuery(e.target.value)} placeholder="Comfortable shoes for running" aria-invalid={Boolean(fields.query)} />
          {fields.query && <small className="ev-field__error">{fields.query}</small>}
        </label>
        <label className="ev-field">
          <span>Query category</span>
          <input value={queryCategory} maxLength={40} onChange={(e) => setQueryCategory(e.target.value)} placeholder="shoes, budget, gifts…" />
        </label>
        <label className="ev-field">
          <span>Priority</span>
          <select value={priority} onChange={(e) => setPriority(e.target.value as EvaluationPriority)}>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </label>
        <label className="ev-field ev-field--wide">
          <span>Expected intent (a label for people)</span>
          <input value={intent} maxLength={300} onChange={(e) => setIntent(e.target.value)} placeholder="Find lightweight running shoes" />
        </label>
      </div>

      <fieldset className="ev-fieldset">
        <legend>Expected relevant products</legend>
        <ProductPicker picked={picked} onAdd={(p) => setPicked((list) => [...list, { productId: p.id, grade: 3, title: p.title, listed: true }])} />
        {picked.length > 0 && (
          <ul className="ev-picked">
            {picked.map((p) => (
              <li key={p.productId} className={p.listed ? '' : 'is-missing'}>
                <span className="ev-picked__title">
                  {p.title}
                  {!p.listed && <small> · not in the shop now</small>}
                </span>
                <select aria-label={`Relevance of ${p.title}`} value={p.grade} onChange={(e) => setPicked((list) => list.map((x) => (x.productId === p.productId ? { ...x, grade: Number(e.target.value) as RelevanceGrade } : x)))}>
                  {GRADES.map((g) => (
                    <option key={g.value} value={g.value}>
                      {g.label}
                    </option>
                  ))}
                </select>
                <button type="button" className="ev-icon-btn" onClick={() => setPicked((list) => list.filter((x) => x.productId !== p.productId))} aria-label={`Remove ${p.title}`}>
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {fields.expectedProducts && <small className="ev-field__error">{fields.expectedProducts}</small>}
      </fieldset>

      <fieldset className="ev-fieldset">
        <legend>What a fitting product looks like (deterministic intent check)</legend>
        <div className="ev-form__grid">
          <label className="ev-field ev-field--wide">
            <span>Expected categories (sub-categories included)</span>
            <select
              multiple
              size={Math.min(6, Math.max(3, categories.length))}
              value={expectedCategories}
              onChange={(e) => setExpectedCategories([...e.target.selectedOptions].map((o) => o.value))}
            >
              {categories.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {optionLabel(c.name, c.level)}
                </option>
              ))}
            </select>
            <small>Ctrl / ⌘ + click to choose several.</small>
          </label>
          <label className="ev-field ev-field--wide">
            <span>Expected attributes (comma-separated)</span>
            <input value={attributes} onChange={(e) => setAttributes(e.target.value)} placeholder="running, lightweight, comfortable" />
            <small>A product fits when its text has at least half of these.</small>
          </label>
          <label className="ev-field">
            <span>Max price (৳, optional)</span>
            <input type="number" inputMode="numeric" min={0} value={maxPrice} onChange={(e) => setMaxPrice(e.target.value)} aria-invalid={Boolean(fields.maxPrice)} />
            {fields.maxPrice && <small className="ev-field__error">{fields.maxPrice}</small>}
          </label>
          <label className="ev-field">
            <span>Pass threshold (NDCG@K, 0-1)</span>
            <input type="number" step="0.05" min={0} max={1} value={minRelevance} onChange={(e) => setMinRelevance(e.target.value)} aria-invalid={Boolean(fields.minRelevance)} />
            {fields.minRelevance && <small className="ev-field__error">{fields.minRelevance}</small>}
          </label>
        </div>
        <label className="ev-check">
          <input type="checkbox" checked={judgeByMetadata} onChange={(e) => setJudgeByMetadata(e.target.checked)} />
          <span>Count other products that fit these criteria as slightly relevant (grade 1)</span>
        </label>
      </fieldset>

      <label className="ev-check">
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
        <span>Active (included when running the whole suite)</span>
      </label>

      <div className="ev-form__actions">
        <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving ? 'Saving…' : initial ? 'Save changes' : 'Create test case'}
        </button>
      </div>
    </form>
  );
}
