# Dera Shanwari Super App

Production static frontend for Dera Shanwari, published at [https://derashanwariss.cc.cd/](https://derashanwariss.cc.cd/). The full application source and development instructions are in [`app-source/`](app-source/README.md).

The `main` branch root contains the built site served by the repository's current GitHub Pages branch deployment. `.github/workflows/static.yml` type-checks and tests the application with Node.js 24, builds the frontend from `app-source/`, then refreshes the root site bundle. The existing `CNAME` file is retained.

GitHub Pages serves static files only; it does not run the Node/Express server in `app-source/server.ts`. Server-dependent features need a separately hosted backend.
