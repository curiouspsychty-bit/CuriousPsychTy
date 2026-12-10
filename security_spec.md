# Security Specification — CuriousPsychTy Studio Firestore Rules

## 1. Data Invariants
1. **Strict Account Isolation**: All workspace data lives under `/users/{userId}` and its 12 typed subcollections. Only the authenticated, email-verified user whose `request.auth.uid == userId` may read, list, create, update, or delete their own documents.
2. **PII Isolation**: `/users/{userId}` contains `email`, `displayName`, and `photoURL`. Blanket `allow list` on `/users` is denied (`false`), and `allow get` is restricted strictly to `isOwner(userId)`.
3. **Master Gate (Subcollections)**: Every subcollection read/write validates parent ownership via `hasOwnerProfile(userId)` (`get(/databases/$(database)/documents/users/$(userId)).data.uid == request.auth.uid`) in addition to the path wildcard `userId == request.auth.uid`.
4. **Entity Integrity & Immutability**: On every subcollection record, `ownerId == request.auth.uid`, `entityId == docId`, `entityType` matches its fixed collection type, and `ownerId`, `entityId`, `entityType`, and `createdAt` are immutable after creation.
5. **Temporal Integrity**: `createdAt == request.time` on `create`; `updatedAt == request.time` on `create` and `update`.
6. **Strict Schema & No Shadow Fields**: `create` enforces `keys().hasAll(...) && keys().hasOnly(...)`; `update` enforces `affectedKeys().hasOnly(...)` inside action-based branches, always wrapped by `isValidUserWorkspaceProfile()` or `isValidWorkspaceEntityRecord()`.
7. **Default Deny**: First rule inside `match /databases/{database}/documents` is `match /{document=**} { allow read, write: if false; }`.

## 2. The "Dirty Dozen" Adversarial Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated read** of `/users/alice/projects/proj_1` (`auth: null`).
2. **Unverified email write** (`auth.uid: "alice"`, `auth.token.email_verified: false`) to `/users/alice`.
3. **Cross-account read** (`auth.uid: "bob"`) reading `/users/alice/projects/proj_1` or `/users/alice` (PII).
4. **Cross-account list scrape** (`auth.uid: "bob"`) listing `/users` or `/users/alice/conversations`.
5. **Identity spoofing on create**: `bob` writes `/users/bob/projects/p1` with `ownerId: "alice"`.
6. **Shadow / ghost field injection**: `alice` creates `/users/alice` with extra field `isAdmin: true`.
7. **ID poisoning**: `alice` writes `/users/alice/projects/bad..id$with/chars` or >128-char ID.
8. **Entity type mismatch**: `alice` writes `entityType: "script"` inside `/users/alice/projects/p1`.
9. **Immutable ownerId hijack on update**: `alice` updates `/users/alice/projects/p1` changing `ownerId`.
10. **Forged server timestamp**: `alice` creates or updates a record with client-chosen `updatedAt` instead of `request.time`.
11. **Oversized string / DoW attack**: `alice` writes `title` with length > 300 chars or `email` > 320 chars.
12. **Orphaned subcollection write**: `alice` writes `/users/alice/projects/p1` before her root `/users/alice` profile exists (fails Master Gate).
