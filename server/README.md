# AgriOpportunity3 API

The server is an Express/TypeScript API using PostgreSQL, Drizzle ORM, Argon2id password hashing, Zod request validation, and signed JWT access tokens.

## Local setup

1. Copy `.env.example` to `.env` and set `DATABASE_URL` to the AgriOpportunity3 database. Never copy credentials from the earlier project.
2. Set a random `ACCESS_TOKEN_SECRET` with at least 32 bytes and configure `ACCESS_TOKEN_ISSUER`, `ACCESS_TOKEN_AUDIENCE`, and `ACCESS_TOKEN_TTL`.
3. Configure `WEB_ORIGIN` to the exact browser origin when web authentication is needed. Local HTTP is allowed only for loopback origins in non-production. Production browser sessions require HTTPS.
4. Install packages with `npm install`.
5. Apply reviewed schema migrations with `npm run db:migrate`.
6. Start the server with `npm run dev`.

The active migration directory is `drizzle-v2/`. Its baseline and subsequent migrations only create or add schema objects. The original four migration files under `drizzle/` are retained unchanged as legacy history and are not run by the current config: legacy migration `0003` drops the original email constraint, so it must not be replayed. The fresh target baseline is generated from the current schema instead.

The `__drizzle_migrations` history is stored in the `drizzle` schema. Before migrating a different environment, verify its database and branch identity; `DATABASE_URL` is used only when `MIGRATION_DATABASE_URL` is not supplied.

## Authentication and account management

- `POST /api/auth/register` stores a normalized email, Argon2id password hash, full name in the profile, privacy consent, consent timestamp, and notice version. Account/profile/native-session creation is transactional.
- `POST /api/auth/login` issues a short-lived access token and a rotating 30-day refresh token.
- `POST /api/auth/refresh` rotates the refresh token. Only a hash is stored in the database.
- `GET /api/auth/me` validates the access token and the current user.
- `POST /api/auth/logout` revokes the access token and refresh session.
- Browser routes use HttpOnly cookies and CSRF/origin checks: `/api/auth/web/register`, `/api/auth/web/login`, `/api/auth/web/logout`.

An administrator must first create a regular account, then explicitly promote it against the configured database:

```powershell
npm run admin:promote -- administrator@example.com
```

The command refuses to proceed unless the expected database name, Neon project ID, and branch ID in `.env` match the connected database. After promotion, administrators can create organizations and manage listings. Organization managers can manage listings for their organization.

## Data APIs

- Opportunities: `GET /api/opportunities` (search, category, location, pagination), `GET /api/opportunities/:id`, `GET /api/opportunities/recommended`, authenticated `POST/PATCH /api/opportunities`.
- Profile: authenticated `GET/PATCH /api/profile`.
- Saved opportunities: authenticated `GET/POST/DELETE /api/saved-opportunities`.
- Application tracker: authenticated `GET/POST/PATCH /api/applications`, `PUT /api/applications/:id/checklist`.
- Notifications: authenticated `GET /api/notifications`, `PATCH /api/notifications/read-all`, `PATCH /api/notifications/:id/read`.
- Organization membership: authenticated `GET/POST /api/organizations`, `POST /api/organizations/:id/members` (creation is administrator-only).
- Opportunity discovery administration (admin only): source registry at `/api/admin/discovery/sources`, candidate review at `/api/admin/discovery/candidates`, approval/rejection at `/api/admin/discovery/candidates/:id/approve` and `/reject`, manual run trigger at `POST /api/admin/discovery/runs`, and run history at `GET /api/admin/discovery/runs`.
- Health: `GET /api/health` performs a database connectivity check.

The feed contains only database listings. No external opportunity source is configured, so an empty result is expected until an authorized administrator or organization manager enters a genuine listing. Application statuses are user-reported; they do not submit applications externally. Notifications are in-app database records only; no push delivery service is configured.

Opportunity discovery infrastructure is prepared but no source adapters are enabled or implemented. The manual run endpoint records a skipped run and does not contact external websites. Admins must record and confirm permitted access before enabling a source. Candidates remain private and unverified until an admin reviews and approves them; approval requires an HTTPS source URL on the approved source host, an HTTPS application URL, supported category, complete listing details, and a valid future closing date. Source identifiers and canonical URLs are used to detect duplicates. The additive migration `drizzle-v2/0002_yielding_sphinx.sql` must be reviewed and applied explicitly; it has not been applied to any database.

## Expo API base URL

Set `EXPO_PUBLIC_API_BASE_URL` in the mobile app environment:

- Browser development: `http://localhost:3000` (also set the backend `WEB_ORIGIN` to the exact Expo web origin, normally `http://localhost:8081`).
- Android emulator: `http://10.0.2.2:3000`.
- Physical Android device: the development computer's reachable LAN address, with port `3000` allowed.
- Production: the deployed HTTPS API origin.

Native access and refresh tokens are stored using Expo SecureStore. Browser sessions use HttpOnly cookies and are not stored in local storage.
