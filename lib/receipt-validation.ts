import { z } from "zod";
import { FIELD_LIMITS } from "./pharmacy-types";

export const SAFE_SERIAL_RE = /^[A-Za-z0-9_-]{1,48}$/;
const NO_CONTROL_CHARS_RE = /^[^\r\n\0]+$/;

export function isSafeReceiptSerial(serial: string): boolean {
  return SAFE_SERIAL_RE.test(serial);
}

export const ReceiptLinePayloadSchema = z
  .object({
    drugName: z
      .string()
      .trim()
      .min(1)
      .max(FIELD_LIMITS.drugNameMax)
      .regex(NO_CONTROL_CHARS_RE, "Invalid control characters in drugName"),
    quantity: z.number().int().positive().max(100_000),
    price: z.number().int().nonnegative().max(1_000_000_000),
    unit: z
      .string()
      .trim()
      .min(1)
      .max(FIELD_LIMITS.unitMax)
      .regex(NO_CONTROL_CHARS_RE, "Invalid control characters in unit"),
  })
  .strict();

export const ReceiptPayloadSchema = z
  .object({
    serial: z
      .string()
      .regex(
        SAFE_SERIAL_RE,
        "Receipt serial may only contain letters, numbers, hyphens, and underscores",
      ),
    date: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(NO_CONTROL_CHARS_RE, "Invalid characters in date"),
    cashier: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(NO_CONTROL_CHARS_RE, "Invalid characters in cashier"),
    paymentMethod: z.enum(["CASH", "CARD", "DIGITAL", "INSURANCE"]),
    customerName: z
      .string()
      .trim()
      .max(FIELD_LIMITS.customerNameMax)
      .regex(/^[^\r\n\0]*$/, "Invalid characters in customerName")
      .optional(),
    branchName: z
      .string()
      .trim()
      .max(FIELD_LIMITS.branchNameMax)
      .regex(/^[^\r\n\0]*$/, "Invalid characters in branchName")
      .optional(),
    currency: z
      .string()
      .trim()
      .min(1)
      .max(FIELD_LIMITS.currencyMax)
      .regex(/^[A-Za-z]{2,8}$/, "Invalid currency code")
      .optional(),
    items: z.array(ReceiptLinePayloadSchema).min(1).max(100),
    total: z.number().int().nonnegative().max(1_000_000_000),
    paid: z.number().int().nonnegative().max(1_000_000_000),
    discount: z.number().int().nonnegative().max(1_000_000_000),
    balance: z.number().int().min(-1_000_000_000).max(1_000_000_000),
  })
  .strict()
  .refine((data) => data.discount <= data.total, {
    message: "Discount cannot exceed total",
  })
  .refine((data) => data.balance === data.paid + data.discount - data.total, {
    message: "Receipt balance mismatch",
  });

export type ValidatedReceiptPayload = z.infer<typeof ReceiptPayloadSchema>;
