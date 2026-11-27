import { FIELD_LIMITS } from "./pharmacy-types";

export interface FieldChange {
  field: string;
  before: string;
  after: string;
}

function normalizeDisplay(val: unknown): string {
  if (val === undefined || val === null) return "—";
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === "object" && "toDate" in val && typeof (val as { toDate: () => Date }).toDate === "function") {
    return (val as { toDate: () => Date }).toDate().toISOString().slice(0, 10);
  }
  const s = String(val);
  return s === "" ? "—" : s;
}

/**
 * Computes exact character-sensitive field diffs between `before` and `after`.
 * Even a 1-character change or 1-cent change is captured accurately.
 */
export function computeFieldChanges(
  beforeObj: Record<string, unknown>,
  afterObj: Record<string, unknown>,
  fields: readonly string[],
  formatters?: Record<string, (val: unknown) => string>,
): FieldChange[] {
  const diffs: FieldChange[] = [];
  for (const field of fields) {
    const fmt = formatters?.[field] ?? normalizeDisplay;
    const beforeStr = fmt(beforeObj[field]);
    const afterStr = fmt(afterObj[field]);
    if (beforeStr !== afterStr) {
      diffs.push({
        field,
        before: beforeStr,
        after: afterStr,
      });
    }
  }
  return diffs;
}

export function computeCreateChanges(
  obj: Record<string, unknown>,
  fields: readonly string[],
  formatters?: Record<string, (val: unknown) => string>,
): FieldChange[] {
  const diffs: FieldChange[] = [];
  for (const field of fields) {
    const fmt = formatters?.[field] ?? normalizeDisplay;
    const val = fmt(obj[field]);
    if (val !== "—") {
      diffs.push({ field, before: "—", after: val });
    }
  }
  return diffs;
}

export function computeDeleteChanges(
  obj: Record<string, unknown>,
  fields: readonly string[],
  formatters?: Record<string, (val: unknown) => string>,
): FieldChange[] {
  const diffs: FieldChange[] = [];
  for (const field of fields) {
    const fmt = formatters?.[field] ?? normalizeDisplay;
    const val = fmt(obj[field]);
    if (val !== "—") {
      diffs.push({ field, before: val, after: "(deleted)" });
    }
  }
  return diffs;
}

/**
 * Serializes field changes safely within Firestore `changesMax` (1800 chars).
 */
export function serializeChanges(changes: FieldChange[]): string | undefined {
  if (changes.length === 0) return undefined;
  const maxLen = FIELD_LIMITS.changesMax;
  const trimList = [...changes];
  while (trimList.length > 0) {
    const json = JSON.stringify(trimList);
    if (json.length <= maxLen) return json;
    if (trimList.length === 1) {
      const only = trimList[0];
      return JSON.stringify([
        {
          field: only.field,
          before: only.before.slice(0, 300),
          after: only.after.slice(0, 300),
        },
      ]).slice(0, maxLen);
    }
    trimList.pop();
  }
  return undefined;
}

export function parseChanges(raw?: string): FieldChange[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is FieldChange =>
          Boolean(x) &&
          typeof x.field === "string" &&
          typeof x.before === "string" &&
          typeof x.after === "string",
      )
      .slice(0, 40);
  } catch {
    return [];
  }
}

export function formatChangesInline(changes: FieldChange[], limit = 3): string {
  if (changes.length === 0) return "";
  const shown = changes
    .slice(0, limit)
    .map((c) => `${c.field}: "${c.before}" -> "${c.after}"`);
  if (changes.length > limit) {
    shown.push(`+${changes.length - limit} more field(s)`);
  }
  return shown.join(" · ");
}

/**
 * Splits `before` and `after` strings around their common prefix & suffix
 * so the UI can visually highlight the exact character(s) modified.
 */
export function computeCharDiffSegments(
  before: string,
  after: string,
): {
  prefix: string;
  changedBefore: string;
  changedAfter: string;
  suffix: string;
} {
  if (before === after) {
    return { prefix: before, changedBefore: "", changedAfter: "", suffix: "" };
  }

  let prefixLen = 0;
  const minLen = Math.min(before.length, after.length);
  while (prefixLen < minLen && before[prefixLen] === after[prefixLen]) {
    prefixLen += 1;
  }

  let suffixLen = 0;
  while (
    suffixLen < minLen - prefixLen &&
    before[before.length - 1 - suffixLen] === after[after.length - 1 - suffixLen]
  ) {
    suffixLen += 1;
  }

  const prefix = before.slice(0, prefixLen);
  const suffix = suffixLen > 0 ? before.slice(before.length - suffixLen) : "";
  const changedBefore = before.slice(prefixLen, before.length - suffixLen);
  const changedAfter = after.slice(prefixLen, after.length - suffixLen);

  return { prefix, changedBefore, changedAfter, suffix };
}
