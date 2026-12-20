# Customer checkout: Supabase backend

## Root cause

The app already contains a Supabase atomic order-creation path (`rpc_create_order_atomic`), but the GitHub Pages build previously supplied neither `VITE_SUPABASE_URL` nor `VITE_SUPABASE_ANON_KEY`. With no Supabase credentials, the automatic backend selector chose Firebase, so customer checkout attempted a Firestore write and surfaced Firestore's permission/quota error.

## Production behavior after the cutover

The Pages build explicitly selects Supabase and uses the project URL `https://ljxazpzltfnowsrhdgwe.supabase.co`. It reads the public Supabase Publishable Key from a GitHub Actions repository secret or variable named `VITE_SUPABASE_ANON_KEY`. The order path calls `rpc_create_order_atomic`, which creates the order and related records atomically in Supabase Postgres. Production fails the build if that key is absent or looks like a Supabase Secret Key / legacy `service_role` key. The app also fails closed if Supabase is explicitly selected but the client key is missing; it does not silently send the order to Firestore.

The existing Firestore checkout branch remains available only for deliberate legacy/local `firebase` or `auto` configurations. It is not the production Pages provider after this change.

## Supabase setup checklist

1. In the Supabase project `ljxazpzltfnowsrhdgwe`, use **Project Settings → API Keys → Publishable Key** (`sb_publishable_...`). The `anon` JWT is also a public client key if the dashboard shows the legacy key format.
2. Store that value in the GitHub repository under **Settings → Secrets and variables → Actions** as a secret or variable with the exact name `VITE_SUPABASE_ANON_KEY`. Do not use `SUPABASE_SECRET_KEY`, `sb_secret_...`, or a `service_role` JWT in any `VITE_*` variable.
3. Confirm migrations `001–004` have been applied to this same Supabase project. They define the schema, RLS, `rpc_create_order_atomic`, Realtime, and Storage policies. The website workflow builds frontend assets; it does not run database migrations.
4. After deployment, place one low-value test order and verify that it appears in Supabase `public.orders` with `channel = 'customer_web'`, along with its order items and tracking row. Do not expect the old Firestore orders to appear automatically; historical data requires a separate migration.

## If checkout still fails

- Open Supabase **Logs → Postgres** and inspect the `rpc_create_order_atomic` error at the time of the attempt. Also check browser Network requests for a failed call to `/rest/v1/rpc/rpc_create_order_atomic`; never share the Publishable Key publicly beyond its intended browser use, and never expose the Secret Key.
- Confirm the deployed Pages build used the latest `main` commit and that the GitHub Actions secret or variable is spelled exactly `VITE_SUPABASE_ANON_KEY`.
- Confirm the four migrations were applied to project `ljxazpzltfnowsrhdgwe`, not a different Supabase project. The app does not dual-write orders to Firebase and Supabase.
- Supabase Publishable/anon keys are intended for browser clients; access control must come from RLS and the bounded atomic RPC, not from hiding that public key. Never solve an access error by disabling RLS or granting unrestricted table writes.
