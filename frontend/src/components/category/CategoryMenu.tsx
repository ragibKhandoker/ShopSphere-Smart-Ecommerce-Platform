import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useCategories } from '../../context/CategoryContext.tsx';
import type { CategoryNode } from '../../types/category.ts';
import { categoryUrl, productCountText } from '../../utils/categories.ts';
import CategoryImage from './CategoryImage.tsx';

// "Shop by Category" in the navbar: main categories on the left; pointing at one (or focusing
// it) shows its sub-categories on the right. With no sub-categories anywhere it is a plain list.
export default function CategoryMenu() {
  const { tree, loading, error, reload } = useCategories();
  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const { pathname, search } = useLocation();

  // Close after navigating.
  useEffect(() => setOpen(false), [pathname, search]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const mega = tree.some((c) => c.children.length);
  const active = tree.find((c) => c.id === activeId) ?? tree.find((c) => c.children.length) ?? tree[0];

  // Right arrow steps from a main category into its sub-categories; left arrow steps back.
  const onMainKey = (e: KeyboardEvent, node: CategoryNode) => {
    if (e.key !== 'ArrowRight' || !node.children.length) return;
    e.preventDefault();
    paneRef.current?.querySelector<HTMLElement>('.cat-menu__sub')?.focus();
  };
  const onPaneKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft') return;
    e.preventDefault();
    ref.current?.querySelector<HTMLElement>('.cat-menu__main a.is-active')?.focus();
  };

  return (
    <div
      className="cat-dropdown"
      ref={ref}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        className={`cat-dropdown__btn ${open ? 'is-open' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <span>Shop by Category</span>
        <ChevronDown size={16} className="cat-dropdown__chevron" aria-hidden="true" />
      </button>

      {open && (
        <div className={`cat-menu ${mega ? 'cat-menu--mega' : ''}`}>
          {tree.length === 0 ? (
            <div className="cat-menu__state">
              {loading ? (
                <div className="acc-skeleton-lines" aria-busy="true" aria-label="Loading categories">
                  <span className="skeleton" />
                  <span className="skeleton" />
                  <span className="skeleton" />
                </div>
              ) : (
                <>
                  <p>{error ? 'Couldn’t load the categories.' : 'No categories yet.'}</p>
                  {error && (
                    <button type="button" className="btn btn--ghost btn--sm" onClick={reload}>
                      <RefreshCw size={14} aria-hidden="true" /> Try again
                    </button>
                  )}
                </>
              )}
            </div>
          ) : (
            <>
              <ul className="cat-menu__main">
                {tree.map((c) => (
                  <li key={c.id}>
                    <Link
                      to={categoryUrl(c)}
                      className={mega && c.id === active?.id ? 'is-active' : ''}
                      onMouseEnter={() => setActiveId(c.id)}
                      onFocus={() => setActiveId(c.id)}
                      onKeyDown={(e) => onMainKey(e, c)}
                    >
                      <CategoryImage image={c.image} size={40} />
                      <span className="cat-menu__text">
                        {c.name}
                        <small>{productCountText(c.productCount)}</small>
                      </span>
                      {c.children.length > 0 && <ChevronRight size={16} aria-hidden="true" />}
                    </Link>
                  </li>
                ))}
              </ul>

              {mega && active && (
                <div className="cat-menu__pane" ref={paneRef} onKeyDown={onPaneKey}>
                  <div className="cat-menu__pane-head">
                    <strong>{active.name}</strong>
                    <Link to={categoryUrl(active)}>View all</Link>
                  </div>
                  {active.children.length ? (
                    <ul className="cat-menu__subs">
                      {active.children.map((c) => (
                        <li key={c.id}>
                          <Link to={categoryUrl(c)} className="cat-menu__sub">
                            <CategoryImage image={c.image} size={52} />
                            <span className="cat-menu__text">
                              {c.name}
                              <small>{productCountText(c.productCount)}</small>
                            </span>
                          </Link>
                          {c.children.length > 0 && (
                            <ul className="cat-menu__deep">
                              {c.children.map((d) => (
                                <li key={d.id}>
                                  <Link to={categoryUrl(d)}>{d.name}</Link>
                                </li>
                              ))}
                            </ul>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="cat-menu__none">{active.description || `Browse everything in ${active.name}.`}</p>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

// The same categories in the phone menu: a category with sub-categories opens in place.
export function MobileCategoryMenu() {
  const { tree } = useCategories();
  return (
    <ul className="mobile-menu__cats">
      {tree.map((c) => (
        <MobileItem key={c.id} node={c} main />
      ))}
    </ul>
  );
}

function MobileItem({ node, main = false }: { node: CategoryNode; main?: boolean }) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(() => pathname.startsWith(`${categoryUrl(node)}/`));
  return (
    <li>
      <div className="mobile-cat">
        <Link to={categoryUrl(node)}>
          {main && <CategoryImage image={node.image} size={36} />}
          {node.name}
        </Link>
        {node.children.length > 0 && (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-label={`${open ? 'Hide' : 'Show'} ${node.name} sub-categories`}
            className={open ? 'is-open' : ''}
          >
            <ChevronDown size={18} aria-hidden="true" />
          </button>
        )}
      </div>
      {open && node.children.length > 0 && (
        <ul className="mobile-cat__subs">
          {node.children.map((c) => (
            <MobileItem key={c.id} node={c} />
          ))}
        </ul>
      )}
    </li>
  );
}
