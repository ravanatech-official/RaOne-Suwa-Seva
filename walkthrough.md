# Security Summary

- **Reviewed Files:**
  - `/app/api/receipt/route.ts`
  - `/lib/firebase-auth-verify.ts`
  - `/lib/receipt-validation.ts`
  - `/lib/demo-sandbox.ts`
  - `/lib/firestore-service.ts`
  - `/components/firebase-provider.tsx`
  - `/components/auth-gate.tsx`
  - `/app/login/page.tsx`
  - `/next.config.ts`
  - `/firebase.json`
  - `/firestore.rules`
  - `/package.json`

- **Issues Resolved:**
  - **Unauthenticated PDF Rendering Endpoint (`/app/api/receipt/route.ts`)**: Added mandatory Firebase Bearer ID token extraction and cryptographic verification against Google SecureToken JWKS (`issuer`, `audience`, `RS256`, `email_verified === true`, and `sub` validation) in `/lib/firebase-auth-verify.ts`, plus a 64 KB raw request size limit (`413`).
  - **Filename / Header Injection & Unbounded Payload Fields (`/lib/receipt-validation.ts`, `/app/api/receipt/route.ts`)**: Replaced loose string validation with strict `.strict()` Zod schemas, enforced `^[A-Za-z0-9_-]{1,48}$` on `serial`, rejected control characters (`\r`, `\n`, `\0`), verified receipt balance equality, and set `X-Content-Type-Options: nosniff` + `Cache-Control: no-store, private`.
  - **Missing Browser & Hosting Security Headers (`/next.config.ts`, `/firebase.json`)**: Disabled `X-Powered-By` and added `Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `X-DNS-Prefetch-Control`, and `Cross-Origin-Opener-Policy: same-origin-allow-popups` (preserving Google SSO popups and embedded preview frames).
  - **Firestore Rule Edge Gaps (`/firestore.rules`)**: Locked `/settings/{settingId}` strictly to `settingId == 'pharmacy'`, made `/users/{userId}.email` immutable on updates, and enforced `isValidSale` / `isValidSaleItem` invariants on Admin sale updates.
  - **Framework Advisories (`/package.json`)**: Upgraded `next` and `eslint-config-next` from `16.4.3` to `16.4.6` to eliminate all 7 Next.js security advisories (`<=16.4.4`). Remaining transitive advisories in `bun audit` sit inside upstream `@grpc/grpc-js` (used internally by Firebase SDK) and `effect` (dev/CLI dependency under unused `prisma`), neither of which is exposed to client inputs.
  - **Demo Mode Data Isolation (`/lib/demo-sandbox.ts`, `/components/firebase-provider.tsx`)**: Built an unrestricted Demo Sandbox that runs 100% in local React memory with zero Firestore reads/writes and zero token persistence, keeping live `suwaseva-db` inventory, customer debt PII, and staff accounts completely unreachable during demos.
  - **CSV Security & Bounded Audit Diffs (`/lib/csv.ts`, `/lib/audit-diff.ts`, `/firestore.rules`)**: Enforced formula-injection neutralization (`=`, `+`, `-`, `@`, `\t`, `\r`) on all CSV exports, strict 2 MB / 500-row upload caps + `FIELD_LIMITS` validation on CSV imports, and bounded character-level `before -> after` diff tracking (`changes <= 1800`) inside append-only `/auditEvents` for Owner governance.

- **Safeguards Verified:**
  - Firestore rules enforce `email_verified == true`, database-backed `MANAGER`/`PHARMACIST` RBAC, `request.time` server timestamps, referential integrity (`exists` / `existsAfter` / `getAfter`), positive integer money/quantity invariants, and append-only `/auditEvents`.
  - Automated test suite (`/lib/__tests__/firestore-rules.test.ts`, `/lib/__tests__/security-hardening.test.ts`, `/lib/__tests__/csv-and-diff.test.ts`), ESLint Firestore rules plugin, TypeScript typecheck, and Next.js production build all pass cleanly.

---

## PoC Verification

### 1. Unauthenticated & Spoofed Call to `/api/receipt` Blocked
- **Scenario:** An external client sends a `POST /api/receipt` request without a valid Firebase Bearer token or with an unverified/forged JWT.
- **Verification:** `extractBearerToken` rejects missing/malformed headers with HTTP `401`. Any provided token is passed to `verifyFirebaseIdToken`, which checks RS256 signature against Google's JWKS, `iss === "https://securetoken.google.com/ravanatek"`, `aud === "ravanatek"`, and `email_verified === true`, returning HTTP `401` with `Cache-Control: no-store, private`.

### 2. Header / Filename Injection & Financial Tampering Rejected
- **Scenario:** An authenticated caller submits `{ serial: 'RSS-1"\r\nSet-Cookie: evil=1', total: 300, paid: 500, discount: 0, balance: 9999 }`.
- **Verification:** Covered in `/lib/__tests__/security-hardening.test.ts`. `ReceiptPayloadSchema.safeParse` rejects `serial` against `^[A-Za-z0-9_-]{1,48}$` and rejects mismatched `balance`, returning HTTP `400` before `generateThermalReceiptPdf` or response header construction runs.

### 3. Demo Sandbox Cannot Touch Live `suwaseva-db`
- **Scenario:** A friend launches the Unrestricted Demo Sandbox on `/login`, adds drugs, processes POS sales, changes settings, and edits staff accounts.
- **Verification:** When `isDemo === true` in `/components/firebase-provider.tsx`, the Firestore `onSnapshot` effect exits immediately (`if (isDemo || !isRealAuthorized || !user) return;`), and every CRUD/POS/Debtor/Settings handler routes strictly to pure in-memory reducers in `/lib/demo-sandbox.ts`. No Firebase credentials or tokens are stored or transmitted, and signing in via Firebase automatically clears `isDemo`.

### 4. Firestore Rule Tampering Checks
- **Scenario:** Authenticated user attempts to create `/settings/rogue_doc`, change their own `email` on `/users/{uid}`, or alter `soldBy` / `total` integrity on `/sales/{saleId}`.
- **Verification:** `/firestore.rules` locks `match /settings/{settingId}` writes strictly to `settingId == 'pharmacy'`, enforces `incoming().email == existing().email` on user updates, and validates all sales fields with `isValidSale(incoming())`. Verified via `npx eslint firestore.rules` and `lib/__tests__/firestore-rules.test.ts`.
