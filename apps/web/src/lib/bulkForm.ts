/**
 * Editing many items with one form (docs/automation.md#editing-several-at-once), whatever the
 * items are: the form shows what they share, says "Mixed" where they differ, and saves only what
 * was changed, laid over each item's own values, so every untouched setting stays each item's own.
 *
 * A form's values (`V`) are grouped into units (`U`): settings changed and compared as one (a
 * schedule's mode and its numbers). A unit is mixed while untouched and its items differ on it,
 * and dirty once touched and either mixed at first or now unlike the value they shared.
 */

/** One setting of the form: the values it is made of, and how two items compare on it. */
export interface BulkUnit<V> {
  keys: readonly (keyof V)[];
  /** Whether `a` and `b` hold the same setting; by default every key's JSON is equal. */
  same?: (a: V, b: V) => boolean;
}

export interface BulkSpec<V, U extends string, Item> {
  units: Record<U, BulkUnit<V>>;
  /** An item's own form values. */
  valuesOf: (item: Item) => V;
  /** Whether a setting means anything to an item; by default, every one to every item. */
  applies?: (unit: U, item: Item) => boolean;
}

export interface BulkState<V, U extends string> {
  /** What the form showed at first: each unit's shared value, or for a mixed one the first item's. */
  base: V;
  /** What the form shows now. */
  shown: V;
  /** The units the items differed on at first. */
  mixed: ReadonlySet<U>;
  /** The units some item takes. */
  applicable: ReadonlySet<U>;
  touched: ReadonlySet<U>;
}

/** What a form's controls ask of a bulk edit about one setting. */
export interface BulkMarks<U extends string> {
  /** The items differ on it, and it hasn't been touched: show "Mixed". */
  mixed: (unit: U) => boolean;
  /** It will change: show "Will change", with Reset. */
  dirty: (unit: U) => boolean;
  /** Back as it was at first. */
  reset: (unit: U) => void;
  /** Some item takes it: offer it. */
  applies: (unit: U) => boolean;
}

const unitNames = <U extends string>(units: Record<U, unknown>) => Object.keys(units) as U[];

function sameUnit<V>(unit: BulkUnit<V>, a: V, b: V): boolean {
  if (unit.same !== undefined) return unit.same(a, b);
  return unit.keys.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
}

/** `to` with `unit`'s keys taken from `from`. */
function withUnit<V>(to: V, from: V, unit: BulkUnit<V>): V {
  const next = { ...to };
  for (const k of unit.keys) next[k] = from[k];
  return next;
}

/** The form's first state over `items` (at least one). */
export function startBulk<V, U extends string, Item>(
  items: readonly Item[],
  spec: BulkSpec<V, U, Item>,
): BulkState<V, U> {
  const first = items[0];
  if (first === undefined) throw new Error("a bulk form needs at least one item");
  const values = items.map((i) => ({ item: i, values: spec.valuesOf(i) }));
  let base = values[0]?.values ?? spec.valuesOf(first);
  const mixed = new Set<U>();
  const applicable = new Set<U>();
  for (const name of unitNames(spec.units)) {
    const unit = spec.units[name];
    const taking = values.filter((v) => spec.applies?.(name, v.item) ?? true);
    const [lead, ...rest] = taking;
    if (lead === undefined) continue;
    applicable.add(name);
    base = withUnit(base, lead.values, unit);
    if (rest.some((v) => !sameUnit(unit, lead.values, v.values))) mixed.add(name);
  }
  return { base, shown: base, mixed, applicable, touched: new Set() };
}

function unitOf<V, U extends string>(spec: BulkSpec<V, U, unknown>, key: keyof V): U | undefined {
  return unitNames(spec.units).find((name) => spec.units[name].keys.includes(key));
}

/** The form with `key` set to `value`, its unit touched. A key no unit owns is never saved. */
export function withValue<V, U extends string, Item, K extends keyof V>(
  state: BulkState<V, U>,
  spec: BulkSpec<V, U, Item>,
  key: K,
  value: V[K],
): BulkState<V, U> {
  const shown = { ...state.shown, [key]: value };
  const unit = unitOf(spec as BulkSpec<V, U, unknown>, key);
  if (unit === undefined) return { ...state, shown };
  return { ...state, shown, touched: new Set([...state.touched, unit]) };
}

/** The form with `unit` back as it was at first: mixed again where the items differ. */
export function withReset<V, U extends string, Item>(
  state: BulkState<V, U>,
  spec: BulkSpec<V, U, Item>,
  unit: U,
): BulkState<V, U> {
  const touched = new Set(state.touched);
  touched.delete(unit);
  return { ...state, shown: withUnit(state.shown, state.base, spec.units[unit]), touched };
}

/** The items differ on `unit`, and it hasn't been touched: the form says "Mixed". */
export const isMixed = <V, U extends string>(state: BulkState<V, U>, unit: U): boolean =>
  state.mixed.has(unit) && !state.touched.has(unit);

/** `unit` will change: touched, and either mixed at first or now unlike the value shared. */
export function isDirty<V, U extends string, Item>(
  state: BulkState<V, U>,
  spec: BulkSpec<V, U, Item>,
  unit: U,
): boolean {
  if (!state.touched.has(unit)) return false;
  return state.mixed.has(unit) || !sameUnit(spec.units[unit], state.shown, state.base);
}

/** `item`'s own values, and them with every dirty unit that applies to it laid over. */
export function overlay<V, U extends string, Item>(
  state: BulkState<V, U>,
  spec: BulkSpec<V, U, Item>,
  item: Item,
): { own: V; next: V } {
  const own = spec.valuesOf(item);
  let next = own;
  for (const name of unitNames(spec.units)) {
    if (!isDirty(state, spec, name) || !(spec.applies?.(name, item) ?? true)) continue;
    next = withUnit(next, state.shown, spec.units[name]);
  }
  return { own, next };
}

/**
 * Each item's own patch (`diff(next, own)`, as its one-item edit would send it), leaving out the
 * items it would leave as they were.
 */
export function bulkPatches<V, U extends string, Item, P extends object>(
  items: readonly Item[],
  state: BulkState<V, U>,
  spec: BulkSpec<V, U, Item>,
  diff: (next: V, own: V) => P,
  idOf: (item: Item) => string,
): { id: string; patch: P }[] {
  return items.flatMap((item) => {
    const { own, next } = overlay(state, spec, item);
    const patch = diff(next, own);
    return Object.keys(patch).length === 0 ? [] : [{ id: idOf(item), patch }];
  });
}
