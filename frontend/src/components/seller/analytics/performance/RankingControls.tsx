import type { FilterCategory, FilterProduct } from '../../../../types/analytics.ts';

// The filter row of a section: selects that keep their label visible, in one line above the charts.

export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <label className="aa-select">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** An optional filter: '' is "all". */
export function Optional({ label, all, value, options, onChange }: { label: string; all: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) {
  return (
    <label className="aa-select">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{all}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export const categoryChoices = (list: FilterCategory[] | undefined) => (list ?? []).map((c) => ({ value: c.id, label: c.name }));
export const productChoices = (list: FilterProduct[] | undefined) => (list ?? []).map((p) => ({ value: p.id, label: p.title }));
