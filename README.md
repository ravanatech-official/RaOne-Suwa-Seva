# RaOne Suwa Seva

> Enterprise Pharmacy Point-of-Sale, FEFO Batch Control & Inventory Management Platform by **Ravana Tech**.

---

## Architecture (Zero-Cost Cloud Run + Firebase)

- **Frontend & SSR**: Next.js 16 (App Router, `output: "standalone"`), React 19, TypeScript 5, Tailwind CSS v4, Lucide Icons
- **Database**: Cloud Firestore database **`suwaseva-db`** (`asia-southeast1`)
- **Authentication & RBAC**: Firebase Authentication (Google SSO + verified Email/Password) backed by `users/{uid}` and hardened Eight-Pillar `firestore.rules`
- **POS & FEFO Engine**: Atomic `runTransaction` deducting nearest-expiry non-quarantined batches first (`lib/fefo.ts`), integer-cent multi-currency ledger (`lib/money.ts`), parked carts, credit debtor linkage, and 80mm thermal PDF receipts (`pdf-lib`)
- **Deployment**: Google Cloud Run (`raone-suwa-seva`, scale-to-zero `min-instances=0`) fronted by Firebase Hosting (`raone-suwa-seva.web.app`)

---

## Local Development

```bash
npm install
npm run dev      # http://localhost:3000
npm test         # Vitest unit + security rule tests
npm run lint     # ESLint (Next.js + @firebase/eslint-plugin-security-rules)
npm run typecheck
npm run build
```

---

## Step 02 — Google Cloud Shell Deployment (`hello.ravanatech@gmail.com`)

Run the idempotent setup script inside Google Cloud Shell on project `ravanatek`:

```bash
chmod +x scripts/cloud-shell-setup.sh
./scripts/cloud-shell-setup.sh
```

Then verify Firebase Authentication providers (**Google** + **Email/Password**) and add Authorized Domains (`raone-suwa-seva.web.app`, `raone-suwa-seva.firebaseapp.com`, and your Cloud Run URL) in the Firebase Console.

---

Built by **Ravana Tech** · Released under the [MIT License](LICENSE).
