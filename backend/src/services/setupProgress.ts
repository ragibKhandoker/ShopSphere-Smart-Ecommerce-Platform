import type { SetupProgress } from '@shopsphere/shared';

// The one rule behind both checklists: the profile (services/profileCompletion.ts) and the shop
// (services/storeSetup.ts). Each of them only says what counts, how much, and whether it is done.

interface Item<K extends string> {
  key: K;
  weight: number;
  required: boolean;
  complete: boolean;
}

const sum = (items: { weight: number }[]) => items.reduce((total, i) => total + i.weight, 0);

/**
 * Everything required is done: 100, with or without the optional ones. Otherwise the share of the weights that are
 * done, rounded down, so 100 always means that nothing required is missing.
 */
const percentageOf = (items: Item<string>[]) =>
  items.every((i) => i.complete || !i.required) ? 100 : Math.min(99, Math.floor((sum(items.filter((i) => i.complete)) / sum(items)) * 100));

export const setupProgress = <K extends string>(items: Item<K>[]): SetupProgress<K> => {
  const percentage = percentageOf(items);
  return {
    percentage,
    isComplete: percentage === 100,
    tasks: items.map(({ key, weight, required, complete }) => ({
      key,
      required,
      weight,
      complete,
      gain: complete ? 0 : percentageOf(items.map((i) => (i.key === key ? { ...i, complete: true } : i))) - percentage,
    })),
  };
};
