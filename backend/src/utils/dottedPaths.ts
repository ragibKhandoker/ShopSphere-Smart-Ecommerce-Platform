// Walking dotted paths (addresses.phone) through Mongoose documents, lean objects and raw MongoDB documents alike.
// Used by field encryption (models/plugins/encryptedFields.ts, services/encryptionMigration.ts).

export type Holder = Record<string, unknown>;

/** The object that holds a value's fields: a Mongoose document's own values, or the object itself. */
const body = (value: unknown): Holder | null => {
  if (!value || typeof value !== 'object') return null;
  const inner = (value as { _doc?: unknown })._doc;
  return inner && typeof inner === 'object' && (value as { $__?: unknown }).$__ ? (inner as Holder) : (value as Holder);
};

/**
 * Calls `visit(holder, key, concretePath)` for every value at `segments`. An array along the way (a list of
 * subdocuments) is entered element by element, and its index goes into the concrete path: addresses.2.phone.
 * Only values that are present are visited. `holder[key] = x` replaces the value in place.
 */
export const forEachLeaf = (root: unknown, segments: readonly string[], visit: (holder: Holder, key: string, concretePath: string) => void, prefix = '') => {
  if (Array.isArray(root)) {
    root.forEach((element, i) => forEachLeaf(element, segments, visit, prefix ? `${prefix}.${i}` : String(i)));
    return;
  }
  const holder = body(root);
  if (!holder || !segments.length) return;
  const [key, ...rest] = segments;
  const here = prefix ? `${prefix}.${key}` : key;
  if (!rest.length) {
    if (Object.prototype.hasOwnProperty.call(holder, key) && holder[key] !== undefined) visit(holder, key, here);
    return;
  }
  forEachLeaf(holder[key], rest, visit, here);
};

/** The value at a concrete path (array indexes included), or undefined. */
export const valueAt = (root: unknown, path: string): unknown => {
  let current: unknown = root;
  for (const segment of path.split('.')) {
    if (Array.isArray(current)) current = /^\d+$/.test(segment) ? current[Number(segment)] : undefined;
    else current = body(current)?.[segment];
    if (current === undefined || current === null) return current;
  }
  return current;
};

const isPlain = (v: unknown): v is Holder => {
  if (!v || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

/** Replaces every string inside plain objects and arrays with `fn(string)`, in place. Other objects are left alone. */
export const walkStrings = (value: unknown, fn: (s: string) => string, depth = 0): void => {
  if (depth > 32) return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (typeof value[i] === 'string') value[i] = fn(value[i]);
      else walkStrings(value[i], fn, depth + 1);
    }
  } else if (isPlain(value)) {
    for (const key of Object.keys(value)) {
      if (typeof value[key] === 'string') value[key] = fn(value[key] as string);
      else walkStrings(value[key], fn, depth + 1);
    }
  }
};
