import type { CategoryNode } from '../types/category.ts';

/** Parents before their children. */
export const flattenTree = (nodes: CategoryNode[]): CategoryNode[] => nodes.flatMap((n) => [n, ...flattenTree(n.children)]);

export const categoryUrl = (category: { path: string }) => `/category/${category.path}`;

export const productCountText = (n: number) => `${n.toLocaleString('en-IN')} ${n === 1 ? 'product' : 'products'}`;

/** The slug the server would make from this name ('' for a name without Latin letters). */
export const slugify = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');

/** Indents an <option> under its parent. */
export const optionLabel = (name: string, level: number) => `${'   '.repeat(level - 1)}${level > 1 ? '– ' : ''}${name}`;
