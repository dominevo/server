/**
 * Build the localized label of every icon-catalog key from the hand-written
 * table in `icon-label-table.json` (one Italian name per key, written as a
 * person would say it in a picker; `en` only where capitalising the key's
 * words reads wrong). Pure: the generator calls it and the spec drives it.
 * Generation FAILS for a key without an Italian entry and for a table entry
 * whose key is no longer in the catalog.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { IconLabel } from "../packages/types/src/device/icon-catalog.generated.js";

export interface IconLabelEntry {
  readonly it: string;
  readonly en?: string;
}

export type IconLabelTable = Readonly<Record<string, IconLabelEntry>>;

export const ICON_LABEL_TABLE: IconLabelTable = JSON.parse(
  readFileSync(join(import.meta.dirname, "icon-label-table.json"), "utf8"),
);

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Labels parallel to `keys`. Throws, naming them, on a key without an entry or an entry without a key. */
export function buildIconLabels(
  keys: readonly string[],
  table: IconLabelTable = ICON_LABEL_TABLE,
): IconLabel[] {
  const known = new Set(keys);
  const missing = keys.filter(
    (k) => table[k] === undefined || table[k].it.trim() === "",
  );
  const stale = Object.keys(table).filter((k) => !known.has(k));
  if (missing.length > 0 || stale.length > 0) {
    const parts: string[] = [];
    if (missing.length > 0) {
      parts.push(
        `${missing.length} icon key(s) have no Italian name: ${missing.join(", ")}`,
      );
    }
    if (stale.length > 0) {
      parts.push(
        `${stale.length} table entr${stale.length === 1 ? "y" : "ies"} name no catalog key: ${stale.join(", ")}`,
      );
    }
    throw new Error(
      `icon labels: ${parts.join("; ")} — fix scripts/icon-label-table.json`,
    );
  }
  return keys.map((key) => {
    const entry = table[key];
    return {
      en:
        entry?.en ??
        capitalise(
          key
            .split("-")
            .filter((w) => w !== "")
            .join(" "),
        ),
      it: entry?.it ?? "",
    };
  });
}
