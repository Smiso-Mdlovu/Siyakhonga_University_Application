# Siyakhonga Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Strict Banking-Style Role Separation**: A standard learner/parent account can only read and update their own `learners/{uid}` profile, read their own `applications` and `orders`, and create `orders` or `Requested` applications bound to `request.auth.uid`. Only a verified administrator (`siyakhongasac@gmail.com` with `email_verified == true` or a document in `admins/{uid}`) can list all learners, read/write `learners/{uid}/adminNotes`, update authoritative application counts (`universitiesAppliedCount`, `tvetsAppliedCount`, `bursariesAppliedCount`, `activeApplicationsCount`), update application/order statuses, or publish/delete prospectuses and marketplace items.
2. **Confidential Admin Notes Isolation**: `learners/{uid}/adminNotes/{noteId}` is strictly inaccessible to the learner (`uid`) or any non-admin user.
3. **Immutable Ownership & Server Timestamps**: `uid`, `learnerUid`, `userUid`, `createdAt`, and `updatedAt` must match authenticated identity and `request.time`.
4. **Bounded Payloads**: Every string field has strict `.size()` upper bounds, and array fields (`packageNames`) are bounded by `.size() <= 25` with first-element type verification.

## 2. Adversarial "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated PII Read**: Unauthenticated `get(/learners/user1)` -> DENIED.
2. **Cross-Tenant PII Read**: Authenticated `user2` reading `get(/learners/user1)` -> DENIED.
3. **Learner Reading Admin Notes**: Authenticated `user1` reading `get(/learners/user1/adminNotes/n1)` -> DENIED.
4. **Privilege Escalation via Counter Tampering**: Authenticated `user1` creating `/learners/user1` with `universitiesAppliedCount: 10` -> DENIED (must initialize at `0`).
5. **Learner Updating Own Application Counts**: Authenticated `user1` updating `activeApplicationsCount` on `/learners/user1` -> DENIED.
6. **Shadow Field Injection**: Authenticated `user1` creating `/learners/user1` with extra field `isAdmin: true` -> DENIED (`hasOnly` rejects).
7. **Unverified Admin Email Spoof**: User with `email: 'siyakhongasac@gmail.com'` and `email_verified: false` reading `/learners` -> DENIED.
8. **Blanket List Scraping**: Non-admin `user1` querying `/orders` without `where('userUid', '==', 'user1')` -> DENIED.
9. **Learner Self-Approving Order**: Authenticated `user1` creating `/orders/o1` with `status: 'Confirmed'` -> DENIED (must be `'Pending Verification'`).
10. **Non-Admin Prospectus Upload**: Authenticated `user1` creating `/prospectuses/p1` -> DENIED.
11. **ID Poisoning**: Authenticated `user1` writing `/orders/<200-char-id>` -> DENIED (`isValidId` rejects > 128 chars).
12. **Client-Forged Timestamp**: Authenticated `user1` creating `/orders/o1` with a past `createdAt` instead of `request.time` -> DENIED.
13. **Unsafe External Affiliate URL Injection**: Admin or user writing `externalProductUrl: 'javascript:alert(1)'` to `/marketplaceItems/m1` -> DENIED (`^https://.*` regex required).
14. **Non-Admin Marketplace Product Creation**: Authenticated `user1` writing affiliate/CJdropshipping items to `/marketplaceItems` -> DENIED.

