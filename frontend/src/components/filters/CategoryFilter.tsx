import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import type { CategoryNode } from '../../types/category.ts';
import { flattenTree } from '../../utils/categories.ts';
import FilterOption from './FilterOption.tsx';

interface CategoryFilterProps {
  nodes: CategoryNode[];
  /** Slug -> products. */
  counts: Map<string, number>;
  chosen: string[];
  onChange: (slugs: string[]) => void;
}

const isInside = (node: { path: string }, parent: { path: string }) => node.path.startsWith(`${parent.path}/`);

/**
 * The category tree. A category stands for everything in it, so choosing one replaces its chosen
 * sub-categories, and choosing a sub-category narrows its parent down to it.
 */
export default function CategoryFilter({ nodes, counts, chosen, onChange }: CategoryFilterProps) {
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const chosenNodes = flattenTree(nodes).filter((n) => chosen.includes(n.slug));
  const holdsChosen = (node: CategoryNode) => chosenNodes.some((c) => isInside(c, node));
  /** Empty ones are left out, unless they are chosen: then they must be there to take off again. */
  const isListed = (node: CategoryNode) => Boolean(counts.get(node.slug)) || chosen.includes(node.slug) || holdsChosen(node);

  const choose = (node: CategoryNode) => {
    if (chosen.includes(node.slug)) return onChange(chosen.filter((s) => s !== node.slug));
    const replaced = chosenNodes.filter((c) => isInside(c, node) || isInside(node, c)).map((c) => c.slug);
    onChange([...chosen.filter((s) => !replaced.includes(s)), node.slug]);
  };

  const branch = (list: CategoryNode[]) => (
    <ul className="filters__tree">
      {list.filter(isListed).map((node) => {
        const checked = chosen.includes(node.slug);
        const children = node.children.filter(isListed);
        const open = toggled[node.slug] ?? (checked || holdsChosen(node));
        return (
          <li key={node.id}>
            <div className="filters__branch">
              <FilterOption checked={checked} partly={holdsChosen(node)} count={counts.get(node.slug) ?? 0} onChange={() => choose(node)}>
                {node.name}
              </FilterOption>
              {children.length > 0 && (
                <button
                  type="button"
                  className="filters__expand"
                  onClick={() => setToggled((t) => ({ ...t, [node.slug]: !open }))}
                  aria-expanded={open}
                  aria-label={`Sub-categories of ${node.name}`}
                >
                  <ChevronDown size={16} aria-hidden="true" />
                </button>
              )}
            </div>
            {open && children.length > 0 && branch(children)}
          </li>
        );
      })}
    </ul>
  );

  return nodes.some(isListed) ? branch(nodes) : <p className="filters__hint">No categories to show</p>;
}
