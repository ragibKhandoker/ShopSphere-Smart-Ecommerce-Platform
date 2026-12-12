import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { categoryApi } from '../api/categoryApi.ts';
import type { CategoryNode } from '../types/category.ts';
import { flattenTree } from '../utils/categories.ts';

// The active categories, loaded once for the whole site: menus, the home page, the shop's
// filter and the sellers' product form all read them from here. Admin changes call reload(),
// so the menus show them straight away.
interface CategoryContextValue {
  /** Main categories, each with its `children`. */
  tree: CategoryNode[];
  /** Every category, parents before their children. */
  categories: CategoryNode[];
  loading: boolean;
  error: string;
  reload: () => Promise<void>;
}

const CategoryContext = createContext<CategoryContextValue | null>(null);

export function CategoryProvider({ children }: { children: ReactNode }) {
  const [tree, setTree] = useState<CategoryNode[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    try {
      setTree((await categoryApi.tree()).categories);
      setError('');
    } catch (err) {
      // Keep what is already on screen; the menu offers "Try again" when there is nothing.
      setError(err instanceof Error ? err.message : 'Couldn’t load the categories');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const value = useMemo(() => ({ tree, categories: flattenTree(tree), loading, error, reload }), [tree, loading, error, reload]);
  return <CategoryContext.Provider value={value}>{children}</CategoryContext.Provider>;
}

export const useCategories = () => {
  const ctx = useContext(CategoryContext);
  if (!ctx) throw new Error('useCategories must be used inside <CategoryProvider>');
  return ctx;
};
