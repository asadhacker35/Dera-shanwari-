# Checkout “Missing or insufficient permissions”

## What the error means

The customer checkout first ensures a Firebase Auth UID, then writes the new customer order to Firestore at `orders/{orderId}`. The message `Missing or insufficient permissions` is Firebase Firestore's `permission-denied` response: the active Firestore database's deployed Security Rules rejected that write. In the current client flow, the primary `orders` write is the operation that fails; a later `publicOrderTracking` write is caught and queued separately, so that secondary tracking write should not cause this checkout error.

The source rules in `app-source/firestore.rules` already contain a narrow customer-order rule. It permits an authenticated customer to create a valid `customer_web` order only when `customerUid` equals that caller's Firebase UID, and it restricts the order state, fields, and total arithmetic. It does not open general database access. If the live app still receives `permission-denied`, likely causes are that the rules in the Firebase Console are older/different, the app is pointed at a different project/database, or the caller did not obtain a Firebase Auth session.

## Important: GitHub Pages does not publish Firebase Rules

The GitHub Actions workflow builds and publishes the static website. It does not deploy Firestore Rules, Firebase Auth settings, Cloud Functions, or Supabase migrations. Therefore, replacing the website bundle alone cannot change the live Firestore permissions.

The app's configured Firebase IDs are in `app-source/firebase-applet-config.json` and `app-source/firebase.json`. The intended project is `gen-lang-client-0720723059`; the named Firestore database is `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`. Confirm that the Firebase Console is showing these exact IDs before changing rules.

## Safest Firestore fix

1. In Firebase Console, open the project above, select the named database above, then open **Firestore Database → Rules**. Do not select a different/default database by mistake.
2. Save a backup of the currently deployed rules first. The repository rules file covers other collections and staff roles too, so do not overwrite a production ruleset without reviewing that backup and the full intended ruleset.
3. Compare the deployed `/orders/{orderId}` create rule with the customer rule in `app-source/firestore.rules` (search for `match /orders/{orderId}` and `isValidCustomerWebOrder`). Publish the repository's complete ruleset only if it is the intended policy for this project/database.
4. In **Authentication → Sign-in method**, enable **Anonymous** if customers can check out without a Firebase account. If Google sign-in is used instead, verify the relevant web domains are in **Authentication → Settings → Authorized domains** (including the live custom domain).
5. Alternatively, from the repository root on a computer with Firebase CLI installed and authenticated, run:

   ```sh
   firebase deploy --only firestore:rules --project gen-lang-client-0720723059
   ```

   `firebase.json` names the Firestore database used by this app. Review the CLI preview/target before confirming deployment.
6. Test a single low-value Cash-on-Delivery order on the live site, then confirm that its `orders/{id}` document has `channel: "customer_web"`, `status: "pending"`, and the current customer's `customerUid`.

Never use `allow read, write: if true` or disable rules to make checkout pass; that would expose orders and customer data.

## Firebase versus Supabase

The website selects one backend per build; it does not write the same order to Firebase and Supabase simultaneously. The current GitHub Pages workflow does not inject `VITE_SUPABASE_ANON_KEY`, so `app-source/src/lib/backendMode.ts` selects Firebase by default. That means a Firebase Firestore error is not fixed by changing Supabase RLS unless the published frontend is deliberately switched to Supabase.

If Supabase is intended to be the active backend instead, configure the correct `VITE_SUPABASE_URL` and a public Supabase publishable/anon key for the frontend build, select Supabase deliberately, then apply and verify the migrations in `app-source/supabase/migrations/` in numeric order. Confirm that customer web orders can execute the atomic order-creation RPC and that RLS permits only the intended `customer_web` insert. Never place `SUPABASE_SECRET_KEY` or a `service_role` key in a `VITE_*` variable or browser bundle.
