# BenchKit

A toolkit for creating ground truth datasets and benchmarking generative AI systems in enterprise contexts. Read the [paper](paper/paper.pdf) for the full methodology.

<img width="49%" alt="BenchKit-manage" src="https://github.com/user-attachments/assets/6ab98f91-6de5-4068-b477-85b5a7760f2d" />
<img width="49%" alt="BenchKit-review" src="https://github.com/user-attachments/assets/2b412660-a450-499b-bc9a-cbe33b0dcebe" />

## Paper

BenchKit implements the benchmarking workflow described in _Benchmarking Workflow for Generative AI Systems_ — an end-to-end pipeline covering ground truth generation, performance benchmarking with statistical validation, and continuous monitoring. See [`paper/paper.pdf`](paper/paper.pdf) for details.

## Features

- **Manage** — CRUD for users, projects, and test cases with multi-file upload (PDF, image, JSON, text)
- **Review** — Validation UI with keyboard navigation, progress tracking, and annotation notes
- **Analyse** — Benchmark comparison with field-level diff via jsondiffpatch

## Quick Start

Prerequisites: Node 18+, pnpm, MongoDB

```bash
pnpm install
cp .env.example .env
pnpm dev
```

This starts MongoDB on port 27017 and Nuxt on `http://localhost:3000`.

If MongoDB is running elsewhere, update `MONGODB_URI` in `.env` and run:

```bash
pnpm dev:standalone
```

## Authentication

Every `/api/*` route requires a Microsoft Entra ID token for a known BenchKit user. Set `AZURE_TENANT_ID` and `AZURE_CLIENT_ID` (the app registration the tokens are issued for); without them the API rejects every request.

- Run behind Azure App Service Authentication (which forwards `X-MS-TOKEN-AAD-ID-TOKEN`) or send `Authorization: Bearer <token>`.
- A token maps to the user whose `azureId` equals its `oid` claim; that user's `role` decides access.
- Add the first admin directly in MongoDB (a `users` document with `role: "admin"` and your `oid` as `azureId`); after that, admins manage users in `/manage`. Admins cannot change their own role or Entra ID, or delete themselves.
- Before enabling this on an existing database, review the `users` collection: the API used to let anyone create users or set `role`/`azureId`.
- Admins manage users, all projects and test cases, `/manage` and `/api/seed` (disabled when `NODE_ENV=production`). Other users see only their own record, the projects they own or belong to, and the test cases assigned to them or to those projects.

## Tests

`pnpm test` builds the app and runs the API authorization tests against a throwaway `mongod` (set `MONGOD_BIN` if it is not on `PATH`).

## Tech Stack

Nuxt 4, Vue 3, TypeScript, MongoDB / Mongoose, Nuxt UI, Tailwind CSS

## License

[MIT](LICENSE)
