# Dera Shanwari Restaurant Ecosystem — Firestore Security Specification

## 1. Data Invariants
1. **Default Deny**: All unmatched paths are denied (`allow read, write: if false`).
2. **Owner/Admin Bootstrap with Verified Email**: Only verified owner emails (`derashanwariresturantfastfood@gmail.com`, `derashanwarirestaurantfastfood@gmail.com` with `email_verified == true`) or UIDs present in `/admins/{uid}` have full administrative privileges.
3. **No Self-Paid Customer Orders**: Customer-created orders MUST have `status == 'new'`, `paymentStatus == 'unpaid'`, and `paidPkr == 0`. Manual JazzCash/Easypaisa proofs stay in `pending_review` until verified by Admin or Counter.
4. **No Collection Scraping of Order Tracking**: `publicOrderTracking/{trackingToken}` forbids `list`; `get` requires a valid high-entropy token (`>= 24` chars).
5. **Waiter Least Privilege**: Waiters can take orders and mark a table `occupied`, but CANNOT release tables to `available`, approve payments, settle COD cash, or void/refund orders.
6. **Rider Isolation**: Riders can only list/read and update delivery status/COD collection on assignments where `resource.data.riderId == request.auth.uid`, and CANNOT mark `cashHandoverStatus == 'received_by_counter'` (Counter/Admin only).
7. **PII Isolation**: `users`, `customers`, `customerAddresses`, and `locationSharingSessions` strictly restrict `get`/`list` to the owning UID or authorized Admin/Counter.
8. **Immutable Audit Trail**: `auditLogs` are strictly append-only by authenticated staff/admin (`allow update, delete: if false`).
9. **Terminal State Locking**: Once an order reaches `completed` or `cancelled`, non-admin updates are strictly rejected.
10. **Strict Temporal Integrity & Resource Limits**: All IDs validated via `isValidId()`, strings size-bounded, arrays size-bounded, timestamps validated against `request.time` where applicable.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Self-Paid Customer Order**: Guest submits `/orders/ord_evil_1` with `paymentStatus: "paid", paidPkr: 2400`. -> **DENIED**.
2. **Role Escalation on Profile Create**: Customer writes `/users/{uid}` with `role: "admin", accountStatus: "approved"`. -> **DENIED**.
3. **Unverified Admin Email Spoof**: User with matching admin email but `email_verified: false` attempts to write `/menuItems/item_1`. -> **DENIED**.
4. **Shadow Field Injection**: Rider updates `/deliveryAssignments/{id}` adding ghost field `counterReceivedPkr: 9999` and `cashHandoverStatus: "received_by_counter"`. -> **DENIED**.
5. **Waiter Table Release Bypass**: Waiter attempts to update `/tables/table_1` setting `status: "available"`. -> **DENIED**.
6. **Public Order Tracking Scraping**: Unauthenticated user calls `list` on `/publicOrderTracking`. -> **DENIED**.
7. **Cross-Customer PII Read**: Customer A calls `get` on `/customers/{customerB_uid}`. -> **DENIED**.
8. **Cross-Rider Assignment Tamper**: Rider A updates `/deliveryAssignments/{id}` belonging to Rider B. -> **DENIED**.
9. **Audit Log Tampering**: Counter or Rider attempts `update` or `delete` on `/auditLogs/{logId}`. -> **DENIED**.
10. **Terminal Order Mutation**: Waiter or Kitchen attempts to update `/orders/{id}` where `existing().status == "completed"`. -> **DENIED**.
11. **Oversized ID Poisoning**: Attacker writes `/orders/${'a'.repeat(500)}`. -> **DENIED**.
12. **Blanket List Query**: Customer calls `list` on `/orders` without filtering to `createdByUid == request.auth.uid`. -> **DENIED**.
