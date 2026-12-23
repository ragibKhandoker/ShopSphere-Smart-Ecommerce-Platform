import type { HelpArticleResponse } from '@shopsphere/shared';
import { AlertCircle, ArrowLeft, BookOpen, ChevronRight, FileQuestion, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { helpArticleSeo, notFoundSeo } from '../../seo/pages.mjs';
import { ApiError } from '../api/client.ts';
import { helpApi } from '../api/helpApi.ts';
import RichText from '../components/assistant/RichText.tsx';
import { site } from '../config/seo.ts';
import useSeo from '../hooks/useSeo.ts';
import { readApiError } from '../utils/accountValidation.ts';
import { HELP_CATEGORY_LABELS, openAssistant } from '../utils/help.ts';
import { formatDate } from '../utils/orderStatus.ts';

// /help/:slug: one Help Center article (docs/AI_TOOL_BASED_ANSWERS.md), with others on the same topic.
export default function HelpArticlePage() {
  const { slug = '' } = useParams();
  const [data, setData] = useState<HelpArticleResponse | null>(null);
  const [error, setError] = useState<{ missing: boolean; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setData(null);
    setError(null);
    helpApi
      .article(slug)
      .then((res) => {
        if (alive) setData(res);
      })
      .catch((err) => alive && setError({ missing: err instanceof ApiError && err.status === 404, message: readApiError(err).message }));
    return () => {
      alive = false;
    };
  }, [slug, attempt]);

  useSeo(data ? helpArticleSeo(site, data.article) : error?.missing ? notFoundSeo(site, 'Article') : null);

  if (error) {
    return (
      <div className="help-page help-page--article">
        <div className="help-state" role="alert">
          {error.missing ? <FileQuestion size={32} aria-hidden="true" /> : <AlertCircle size={32} aria-hidden="true" />}
          <strong>{error.missing ? 'This article doesn’t exist' : 'The article couldn’t be loaded'}</strong>
          <p>{error.missing ? 'It may have been moved or taken down.' : error.message}</p>
          <div className="help-state__actions">
            {!error.missing && (
              <button type="button" className="btn btn--primary btn--sm" onClick={() => setAttempt((n) => n + 1)}>
                Try again
              </button>
            )}
            <Link to="/help" className="btn btn--ghost btn--sm">
              Back to the Help Center
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="help-page help-page--article" aria-busy="true">
        <div className="help-article help-article--skeleton" aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
        </div>
      </div>
    );
  }

  const { article, related } = data;
  return (
    <div className="help-page help-page--article">
      <nav className="help-crumbs" aria-label="Breadcrumb">
        <Link to="/help">
          <ArrowLeft size={14} aria-hidden="true" /> Help Center
        </Link>
        <ChevronRight size={14} aria-hidden="true" />
        <Link to={`/help?category=${article.category}`}>{HELP_CATEGORY_LABELS[article.category]}</Link>
      </nav>

      <div className="help-article-layout">
        <article className="help-article">
          <span className="help-card__cat">{HELP_CATEGORY_LABELS[article.category]}</span>
          <h1>{article.title}</h1>
          <p className="help-article__meta">Last updated {formatDate(article.updatedAt)}</p>
          <RichText text={article.content} className="help-article__body" />
          {article.tags.length > 0 && (
            <ul className="help-article__tags" aria-label="Topics">
              {article.tags.map((t) => (
                <li key={t}>
                  <Link to={`/help?search=${encodeURIComponent(t)}`}>{t}</Link>
                </li>
              ))}
            </ul>
          )}
          <div className="help-article__ask">
            <Sparkles size={18} aria-hidden="true" />
            <span>Still unsure? The assistant can check this for your own order.</span>
            <button type="button" className="btn btn--primary btn--sm" onClick={() => openAssistant()}>
              Ask the assistant
            </button>
          </div>
        </article>

        {related.length > 0 && (
          <aside className="help-related" aria-label="Related articles">
            <h2>Related articles</h2>
            <ul>
              {related.map((a) => (
                <li key={a.id}>
                  <Link to={`/help/${a.slug}`}>
                    <BookOpen size={16} aria-hidden="true" />
                    <span>{a.title}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </aside>
        )}
      </div>
    </div>
  );
}
