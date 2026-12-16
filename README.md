# Dera Shanwari — Customer Storefront & QR Dine-In PWA

Installable Progressive Web App for Dine-In QR ordering, Takeaway, and Delivery with live catalog price revalidation, high-entropy token-gated live order tracking, private Firebase Storage payment proof uploads, and durable IndexedDB offline order queueing.

## Entry Point & PWA Assets
- `index.html` — Customer storefront & checkout (zoom enabled, 320px–desktop)
- `manifest.webmanifest` — Web App Manifest (`display: standalone`)
- `sw.js` — Service Worker with app-shell precaching, Firebase SDK caching, and user-triggered `SKIP_WAITING` update flow
- `icons/icon-192.svg`, `icons/icon-512.svg` — Maskable/any PWA icons
- `js/customer.js`, `js/shared/*`, `css/common.css`, `css/styles.css`

## Security & Privacy Highlights
- Orders created with `paymentStatus: 'unpaid'` and `paidPkr: 0` (client never self-marks `paid` or `partial`).
- Online payment proofs are validated (`image/jpeg|png|webp|heic`, <=5MB) and uploaded to private Storage `/paymentProofs/{orderId}/{trackingToken}/{fileName}` for authorized Counter/Admin verification.
- Order tracking uses 192-bit unguessable `trackingToken` documents under `publicOrderTracking/{trackingToken}` (collection listing forbidden).
- Live catalog prices are revalidated at checkout so stale local prices never override server prices.

## Local Preview
```bash
npx serve . -l 5003
# Test QR dine-in: http://localhost:5003/?tableId=table_3&orderType=dine_in&env=emulator
```

## Staging-First Deployment & Production Safety
- **CRITICAL**: Do NOT overwrite the live customer site (`https://derashanwariss.cc.cd/`) without explicit owner approval, staging validation, and rollback verification.
1. Copy `.firebaserc.example` to `.firebaserc` pointing ONLY to staging.
2. Deploy `Shared_Backend` rules (`firestore.rules`, `storage.rules`, `firestore.indexes.json`) to staging first.
3. Run `firebase use staging && firebase deploy --only hosting:customer`.
4. Verify PWA installability, offline reload, IndexedDB queue recovery, QR dine-in URL parameters, payment proof upload, and token-gated tracking on staging.
5. Rollback via `firebase hosting:clone <SITE>:<PREVIOUS_VERSION_ID> <SITE>:live`.
