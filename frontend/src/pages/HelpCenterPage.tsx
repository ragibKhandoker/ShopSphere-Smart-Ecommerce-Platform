import type { HelpArticleCategory, HelpArticleListResponse } from '@shopsphere/shared';
import { AlertCircle, BookOpen, ChevronRight, LifeBuoy, Mail, Phone, Search, SearchX, Sparkles, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { helpApi } from '../api/helpApi.ts';
import Pagination from '../components/common/Pagination.tsx';
import useBusinessInfo, { telOf } from '../hooks/useBusinessInfo.ts';
import { readApiError } from '../utils/accountValidation.ts';
import { HELP_CATEGORIES, HELP_CATEGORY_LABELS, openAssistant } from '../utils/help.ts';
import { formatDate } from '../utils/orderStatus.ts';

// /help: the Help Center (docs/AI_TOOL_BASED_ANSWERS.md). Search and browse published articles by category; the
// shopping assistant answers from the same articles, and from the shop's live rules.
export default function HelpCenterPage() {
  const { email, hotline, hours } = useBusinessInfo();
  const [params, setParams] = useSearchParams();
  const search = params.get('search') ?? '';
  const rawCategory = params.get('category') as HelpArticleCategory | null;
  const category = rawCategory && HELP_CATEGORIES.includes(rawCategory) ? rawCategory : undefined;
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);

  const [text, setText] = useState(search);
  const [data, setData] = useState<HelpArticleListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => setText(search), [search]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    helpApi
      .list({ search: search || undefined, category, page, limit: 12 })
      .then((res) => alive && setData(res))
      .catch((err) => alive && setError(readApiError(err).message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [search, category, page, attempt]);

  const go = (next: { search?: string; category?: HelpArticleCategory | null }) => {
    const p = new URLSearchParams(params);
    if (next.search !== undefined) (next.search ? p.set('search', next.search) : p.delete('search'));
    if (next.category !== undefined) (next.category ? p.set('category', next.category) : p.delete('category'));
    p.delete('page');
    setParams(p);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    go({ search: text.trim() });
  };

  const hrefFor = (n: number) => {
    const p = new URLSearchParams(params);
    if (n > 1) p.set('page', String(n));
    else p.delete('page');
    const q = p.toString();
    return `/help${q ? `?${q}` : ''}`;
  };

  const counts = new Map(data?.categories.map((c) => [c.category, c.count]));
  const total = data?.categories.reduce((n, c) => n + c.count, 0) ?? 0;

  return (
    <div className="help-page">
      <header className="help-hero">
        <span className="help-hero__icon" aria-hidden="true">
          <LifeBuoy size={28} />
        </span>
        <h1>How can we help?</h1>
        <p>Search our guides about ordering, delivery, payment, returns and your account.</p>
        <form className="help-search" role="search" onSubmit={submit}>
          <Search size={18} aria-hidden="true" />
          <label htmlFor="help-search" className="sr-only">
            Search the Help Center
          </label>
          <input id="help-search" type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. return a damaged item" maxLength={80} />
          {text && (
            <button type="button" className="help-search__clear" onClick={() => (setText(''), go({ search: '' }))} aria-label="Clear the search">
              <X size={16} />
            </button>
          )}
          <button type="submit" className="btn btn--primary">
            Search
          </button>
        </form>
        <button type="button" className="help-hero__ask" onClick={() => openAssistant()}>
          <Sparkles size={16} aria-hidden="true" /> Or ask the shopping assistant
        </button>
      </header>

      <div className="help-layout">
        <nav className="help-categories" aria-label="Help topics">
          <button type="button" className={!category ? 'is-active' : ''} onClick={() => go({ category: null })} aria-pressed={!category}>
            <span>All topics</span>
            {data && <span className="help-categories__count">{total}</span>}
          </button>
          {HELP_CATEGORIES.filter((c) => !data || counts.has(c) || c === category).map((c) => (
            <button key={c} type="button" className={category === c ? 'is-active' : ''} onClick={() => go({ category: c })} aria-pressed={category === c}>
              <span>{HELP_CATEGORY_LABELS[c]}</span>
              {data && <span className="help-categories__count">{counts.get(c) ?? 0}</span>}
            </button>
          ))}
        </nav>

        <section className="help-results" aria-busy={loading}>
          <div className="help-results__head">
            <h2>{search ? `Results for “${search}”` : category ? HELP_CATEGORY_LABELS[category] : 'All articles'}</h2>
            {data && !loading && (
              <span>
                {data.total} article{data.total === 1 ? '' : 's'}
              </span>
            )}
          </div>

          {error ? (
            <div className="help-state" role="alert">
              <AlertCircle size={28} aria-hidden="true" />
              <strong>The Help Center couldn’t be loaded</strong>
              <p>{error}</p>
              <button type="button" className="btn btn--primary btn--sm" onClick={() => setAttempt((n) => n + 1)}>
                Try again
              </button>
            </div>
          ) : loading && !data ? (
            <div className="help-grid">
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="help-card help-card--skeleton" aria-hidden="true" />
              ))}
            </div>
          ) : data && data.articles.length === 0 ? (
            <div className="help-state">
              <SearchX size={28} aria-hidden="true" />
              <strong>No articles found</strong>
              <p>Try other words, or ask the assistant: it can also look up products and your orders.</p>
              <button type="button" className="btn btn--primary btn--sm" onClick={() => openAssistant(search || undefined)}>
                <Sparkles size={14} aria-hidden="true" /> Ask the assistant
              </button>
            </div>
          ) : (
            <div className={`help-grid${loading ? ' is-loading' : ''}`}>
              {data?.articles.map((a) => (
                <Link key={a.id} to={`/help/${a.slug}`} className="help-card">
                  <span className="help-card__cat">{HELP_CATEGORY_LABELS[a.category]}</span>
                  <strong className="help-card__title">{a.title}</strong>
                  <span className="help-card__excerpt">{a.excerpt}</span>
                  <span className="help-card__foot">
                    <span>Updated {formatDate(a.updatedAt)}</span>
                    <ChevronRight size={16} aria-hidden="true" />
                  </span>
                </Link>
              ))}
            </div>
          )}
          {data && data.pages > 1 && <Pagination page={page} pages={data.pages} hrefFor={hrefFor} />}
        </section>
      </div>

      <section className="help-contact" aria-label="Contact support">
        <div>
          <BookOpen size={22} aria-hidden="true" />
          <div>
            <strong>Still need help?</strong>
            <p>{hours ? `Our team answers ${hours}.` : 'Write to our team, and we’ll get back to you.'}</p>
          </div>
        </div>
        <Link to="/contact" className="btn btn--primary">
          Contact us
        </Link>
        <a href={telOf(hotline)} className="btn btn--ghost">
          <Phone size={16} aria-hidden="true" /> {hotline}
        </a>
        <a href={`mailto:${email}`} className="btn btn--ghost">
          <Mail size={16} aria-hidden="true" /> {email}
        </a>
      </section>
    </div>
  );
}
