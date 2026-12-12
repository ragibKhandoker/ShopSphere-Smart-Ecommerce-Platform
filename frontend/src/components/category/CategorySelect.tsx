import { useMemo } from 'react';
import Field from '../common/ProductField.tsx';

interface Option {
  id: string;
  slug: string;
  name: string;
  parentId: string | null;
  /** Admin lists: false when hidden from customers. */
  visible?: boolean;
}

interface CategorySelectProps {
  /** Every category that may be chosen, parents before their children. */
  categories: Option[];
  /** Slug of the chosen category, at any level. */
  value: string;
  onChange: (slug: string) => void;
  error?: string;
  disabled?: boolean;
}

const label = (c: Option) => (c.visible === false ? `${c.name} (hidden)` : c.name);

/**
 * Category fields of the product forms: the main category first, then one more list for each
 * level that has sub-categories. The product goes into the deepest one chosen; leaving a
 * sub-category empty keeps it in the category above.
 */
export default function CategorySelect({ categories, value, onChange, error, disabled }: CategorySelectProps) {
  const { chain, childrenOf } = useMemo(() => {
    const byId = new Map(categories.map((c) => [c.id, c]));
    const parentOf = (c: Option) => (c.parentId && byId.has(c.parentId) ? c.parentId : '');
    const groups = new Map<string, Option[]>();
    for (const c of categories) groups.set(parentOf(c), [...(groups.get(parentOf(c)) ?? []), c]);
    // From the chosen category up to its main category.
    const path: Option[] = [];
    for (let c = categories.find((o) => o.slug === value); c; c = byId.get(parentOf(c))) path.unshift(c);
    return { chain: path, childrenOf: (id: string) => groups.get(id) ?? [] };
  }, [categories, value]);

  const empty = categories.length === 0;
  // The product's category isn't offered any more (e.g. an admin hid it): keep it selected.
  const unknown = Boolean(value) && !empty && chain.length === 0;

  return (
    <>
      <Field label="Category" error={error}>
        <select value={chain[0]?.slug ?? (unknown ? value : '')} onChange={(e) => onChange(e.target.value)} disabled={disabled || empty}>
          <option value="">{empty ? 'Loading…' : 'Choose a category'}</option>
          {unknown && <option value={value}>{value} (hidden)</option>}
          {childrenOf('').map((c) => (
            <option key={c.id} value={c.slug}>
              {label(c)}
            </option>
          ))}
        </select>
      </Field>
      {chain.map((parent, i) => {
        const options = childrenOf(parent.id);
        if (!options.length) return null;
        return (
          <Field
            key={parent.id}
            label={i === 0 ? 'Sub-category' : `Type of ${parent.name}`}
            optional
            hint={chain[i + 1] ? undefined : `None: listed directly in ${parent.name}`}
          >
            <select value={chain[i + 1]?.slug ?? ''} onChange={(e) => onChange(e.target.value || parent.slug)} disabled={disabled}>
              <option value="">None</option>
              {options.map((c) => (
                <option key={c.id} value={c.slug}>
                  {label(c)}
                </option>
              ))}
            </select>
          </Field>
        );
      })}
    </>
  );
}
