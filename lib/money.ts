// All money is stored as integer cents. Convert only at the edges.

export const SUPPORTED_CURRENCIES = [
  { code: "USD", label: "USD ($)" },
  { code: "LKR", label: "LKR (Rs.)" },
  { code: "EUR", label: "EUR (€)" },
  { code: "GBP", label: "GBP (£)" },
  { code: "INR", label: "INR (₹)" },
  { code: "KSh", label: "KSh" },
] as const;

export function getDefaultCurrency(): string {
  return process.env.NEXT_PUBLIC_CURRENCY ?? "USD";
}

// Sanity ceiling: no single amount should exceed ~10 million units. Guards
// against fat-finger / overflow values corrupting reconciliation.
const MAX_AMOUNT = 10_000_000;

/** "12.50" | 12.5 -> 1250 cents. Throws on garbage or absurd values. */
export function toCents(value: string | number): number {
  const n = typeof value === "string" ? Number(value.trim()) : value;
  if (!Number.isFinite(n) || n < 0 || n > MAX_AMOUNT) {
    throw new Error("Invalid amount");
  }
  return Math.round(n * 100);
}

/** Safe variant for live UI preview calculations; returns null on invalid/overflow input. */
export function tryToCents(value: string | number): number | null {
  try {
    return toCents(value);
  } catch {
    return null;
  }
}

/** 1250 -> 12.5 */
export function fromCents(cents: number): number {
  return cents / 100;
}

/** 1250 -> "USD 12.50" (or specified currency code) */
export function formatMoney(cents: number, currency?: string): string {
  const safe = Number.isFinite(cents) ? cents : 0;
  const code = currency || getDefaultCurrency();
  return `${code} ${fromCents(safe).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
