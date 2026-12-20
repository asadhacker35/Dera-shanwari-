# Dera Shanwari Super App

Restaurant operations suite for customer ordering, administration, counter, waiter, and rider workflows. This folder contains the React/Vite frontend, a Node/Express server, Firebase configuration and security rules, Supabase migrations, Android companion projects, and automated tests.

## Requirements

- Node.js **24.12.0 or newer** (current Firebase dependencies require this runtime).
- npm (included with Node.js).

## Local development

```bash
npm ci
cp .env.example .env
# Fill only the values needed for the feature you are testing.
npm run dev
```

The development command starts the Node/Express server and the Vite development app. Keep private values such as `GEMINI_API_KEY`, `FIREBASE_SERVICE_ACCOUNT_JSON`, and `SUPABASE_SECRET_KEY` in an untracked local `.env` file or a managed secret store. Never put server secrets in `VITE_*` variables.

## Verify and build

```bash
npm run lint
npm test
npm run build
```

`npm test` discovers and runs every `*.test.ts` test below `tests/`. The production frontend bundle is written to `dist/`.

## GitHub Pages deployment

The repository-root workflow at `../.github/workflows/static.yml` installs from this folder's `package-lock.json`, type-checks, runs the full test suite, and builds the frontend for the domain root. On `main`, it refreshes the static bundle in the repository root, which is served by the existing branch-based GitHub Pages configuration. The root `CNAME` file remains in place.

GitHub Pages serves static files only. It does **not** run `server.ts` or Express API endpoints. Features that require those server endpoints (for example server-side AI or privileged Supabase operations) need a separately hosted Node/Firebase Functions backend and its secrets configured there.

## Security notes

- The Firebase web API key and Firebase app identifiers in `firebase-applet-config.json` are client-side configuration, not server credentials; protect data with Firebase Security Rules and restrict the key to the required APIs/domains where applicable.
- Do not commit `.env` files, service-account JSON, private keys, or Supabase secret/service-role keys.
- `.aistudio/` generated logs and local build/dependency folders are excluded from version control.
