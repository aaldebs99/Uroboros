import { useState } from "react";

import {
  bulkPatches,
  isDirty,
  isMixed,
  overlay,
  startBulk,
  withReset,
  withValue,
  type BulkMarks,
  type BulkSpec,
} from "./bulkForm";

/** A bulk edit's form (`bulkForm.ts`) held in React: what it shows, its marks, and its patches. */
export interface BulkForm<V, U extends string, Item> extends BulkMarks<U> {
  values: V;
  set: <K extends keyof V>(key: K, value: V[K]) => void;
  /** The units that will change, in the spec's order. */
  changed: U[];
  /** An item's own values with every change that applies to it laid over. */
  overlay: (item: Item) => V;
  /** Each item's own patch; none for an item left as it was. */
  patches: <P extends object>(diff: (next: V, own: V) => P) => { id: string; patch: P }[];
}

/** A form over `items` (at least one), taken as they are when it mounts. */
export function useBulkForm<V, U extends string, Item>(
  items: readonly Item[],
  spec: BulkSpec<V, U, Item>,
  idOf: (item: Item) => string,
): BulkForm<V, U, Item> {
  const [state, setState] = useState(() => startBulk(items, spec));
  const dirty = (unit: U) => isDirty(state, spec, unit);
  return {
    values: state.shown,
    set: (key, value) => {
      setState((s) => withValue(s, spec, key, value));
    },
    mixed: (unit) => isMixed(state, unit),
    dirty,
    reset: (unit) => {
      setState((s) => withReset(s, spec, unit));
    },
    applies: (unit) => state.applicable.has(unit),
    changed: (Object.keys(spec.units) as U[]).filter(dirty),
    overlay: (item) => overlay(state, spec, item).next,
    patches: (diff) => bulkPatches(items, state, spec, diff, idOf),
  };
}
