# Security Specification — RaOne Suwa Seva (Ravana Tech)

## 1. Data Invariants
1. **Identity & RBAC**: Every staff document in `/users/{userId}` MUST match the caller's Firebase Auth `uid`, have `email_verified == true`, and only `MANAGER` or bootstrapped Ravana Tech owners (`hello.ravanatech@gmail.com`, `roshineef@gmail.com`) can assign `MANAGER` role or activate/deactivate accounts.
2. **Server Timestamps**: All `createdAt` and `updatedAt` fields MUST equal `request.time`. `createdAt` and creator/owner UIDs (`uid`, `createdBy`, `soldBy`) are immutable after creation.
3. **Referential Integrity**:
   - `/stocks/{stockId}` MUST reference an existing `/drugs/{drugId}` and `/suppliers/{supplierId}`.
   - `/sales/{saleId}/items/{itemId}` MUST belong to an existing `/sales/{saleId}` created by the caller (or manager).
   - `/debtors/{debtorId}` MUST reference an existing `/drugs/{drugId}`.
4. **Integer Cents & Non-Negative Quantities**: All monetary values (`price`, `buyingPrice`, `sellingPrice`, `total`, `paid`, `discount`, `amountOwed`, `deposit`) MUST be non-negative integers (`int`). Stock `remaining` MUST satisfy `0 <= remaining <= quantity`.
5. **Terminal State Locking**: Once a `/debtors/{debtorId}` record reaches `settled == true`, non-managers cannot modify it. `/sales/{saleId}`, `/sales/{saleId}/items/{itemId}`, and `/auditEvents/{eventId}` are append-only immutable ledgers for non-managers.
6. **PII Protection**: `/users/{userId}` containing staff `email` and `phone` can only be read by the user themselves or an active Manager/Admin.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Privilege Escalation on Signup**: Self-create `/users/{uid}` with `role: "MANAGER", active: true` as an unprivileged user -> `PERMISSION_DENIED`.
2. **Shadow Field Injection**: Create `/drugs/{id}` with extra ghost field `isApproved: true` -> `PERMISSION_DENIED` (`hasOnly` rejection).
3. **Email Spoofing**: Authenticate with matching admin email where `email_verified: false` -> `PERMISSION_DENIED`.
4. **Cross-User PII Read**: Non-manager `PHARMACIST` reads another staff member's `/users/{otherUid}` document -> `PERMISSION_DENIED`.
5. **ID Poisoning**: Create `/drugs/{veryLong1500CharId}` -> `PERMISSION_DENIED` (`isValidId` fails).
6. **Negative Price / Money Tampering**: Create `/drugs/{id}` with `price: -500` -> `PERMISSION_DENIED`.
7. **Timestamp Forgery**: Create `/sales/{id}` with backdated `createdAt` != `request.time` -> `PERMISSION_DENIED`.
8. **Orphaned Stock Batch**: Create `/stocks/{id}` pointing to non-existent `drugId: "missing_drug"` -> `PERMISSION_DENIED` (`exists()` fails).
9. **Pharmacist Manager-Action Bypass**: Authenticated `PHARMACIST` attempts to create `/suppliers/{id}` or update `/drugs/{id}` price -> `PERMISSION_DENIED`.
10. **Stock Oversell / Overflow**: Update `/stocks/{id}` setting `remaining: 9999` > `quantity` or `remaining: -1` -> `PERMISSION_DENIED`.
11. **Debtor Terminal Tampering**: Non-manager updates `/debtors/{id}` after `settled == true` -> `PERMISSION_DENIED`.
12. **Audit Log Erasure**: Staff member attempts to delete or edit `/auditEvents/{id}` -> `PERMISSION_DENIED`.
