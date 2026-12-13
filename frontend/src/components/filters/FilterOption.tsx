import { useEffect, useRef, type ReactNode } from 'react';

interface FilterOptionProps {
  checked: boolean;
  onChange: () => void;
  children: ReactNode;
  /** Products it would show. */
  count?: number;
  /** Radio buttons that belong together share this name. Without one it is a checkbox. */
  radio?: string;
  /** Something below it is chosen. */
  partly?: boolean;
}

/** A choice with its number of products. One that would show nothing can't be picked. */
export default function FilterOption({ checked, onChange, children, count, radio, partly = false }: FilterOptionProps) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (input.current) input.current.indeterminate = partly && !checked;
  }, [partly, checked]);

  const empty = count === 0 && !checked;
  return (
    <label className={`filters__check ${checked ? 'is-checked' : ''} ${empty ? 'is-empty' : ''}`}>
      <input ref={input} type={radio ? 'radio' : 'checkbox'} name={radio} checked={checked} onChange={onChange} disabled={empty} />
      <span>{children}</span>
      {count !== undefined && <small>{count.toLocaleString('en-IN')}</small>}
    </label>
  );
}
