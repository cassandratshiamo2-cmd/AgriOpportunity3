# AgriOpportunity3 API

The server is an Express/TypeScript API using PostgreSQL, Drizzle ORM, Argon2id password hashing, Zod request validation, and signed JWT access tokens.

## Local setup

1. Copy `.env.example` to `.env` and set `DATABASE_URL` to the AgriOpportunity3 database. Never copy credentials from the earlier project.
2. Set a random `ACCESS_TOKEN_SECRET` with at least 32 bytes and configure `ACCESS_TOKEN_ISSUER`, `ACCESS_TOKEN_AUDIENCE`, and `ACCESS_TOKEN_TTL`.
3. Configure `WEB_ORIGIN=http://localhost:8081` for local browser authentication. The development API allows only the configured origin (and any explicitly configured `WEB_ADDITIONAL_ORIGINS`); Expo web must run on port 8081. Local HTTP is allowed only for loopback origins in non-production. Production browser sessions require HTTPS.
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

The command refuses to proceed unless the expected database name, Neon project ID, and branch ID in `.env` match the connected database. After promotion, administrators can create organizations and manage listings. Organization owners and managers can create and edit draft listings for their organization, but only administrators can publish or modify already-published listings. Publisher-submitted listings with human review are not implemented yet.

## Data APIs

- Opportunities: `GET /api/opportunities` (full-text search across title, organisation, description, location, and category; category/location/date filters; relevance, closing-date, and newest sorting; pagination), `GET /api/opportunities/:id`, `GET /api/opportunities/recommended` (the same filters applied to the authenticated user’s weighted matches), authenticated `POST/PATCH /api/opportunities`. Optional query parameters include `search`, `category`, `location`, `closingAfter`, `closingBefore`, and `sort` (`relevance` with a search, `closingDate`, or `newest`). Public feeds and recommendations include only published listings that have not expired.
- Profile: authenticated `GET/PATCH /api/profile`.
- Saved opportunities: authenticated `GET/POST/DELETE /api/saved-opportunities`.
- Application tracker: authenticated `GET/POST/PATCH /api/applications`, `PUT /api/applications/:id/checklist`.
- Notifications: authenticated `GET /api/notifications`, `PATCH /api/notifications/read-all`, `PATCH /api/notifications/:id/read`.
- Organization membership: authenticated `GET/POST /api/organizations`, `POST /api/organizations/:id/members` (creation is administrator-only).
- Opportunity discovery administration (admin only): source registry at `/api/admin/discovery/sources`, candidate review at `/api/admin/discovery/candidates`, approval/rejection at `/api/admin/discovery/candidates/:id/approve` and `/reject`, manual run trigger at `POST /api/admin/discovery/runs`, and run history at `GET /api/admin/discovery/runs`.
- Health: `GET /api/health` performs a database connectivity check.

The feed contains only database listings; external sources must meet the approval and publication conditions below before they can be published. Application statuses are user-reported; they do not submit applications externally. Notifications are in-app database records only; no push delivery service is configured.
The mobile Application tracker is available from the Profile screen and opportunity details; checklist tasks are user-authored and stored per authenticated application.

Recommendations are calculated from the authenticated user's current profile and published, non-expired opportunities. The response includes a 0–100 weighted profile-match score and the matching profile signals; a match is not an eligibility decision. The model weights field of study at 25%, education at 20%, skills at 20%, interests at 15%, location at 15%, and institution at 5%, normalizing over populated profile criteria. Authenticated Explore can request `includeUnmatched=true` with `page` and `pageSize` to score every published listing while retaining the public listing order. Profile edits are persisted before the mobile Home and Explore recommendation views refresh.

### Conservative HTML opportunity discovery

The HTML adapter is restricted to these exact official source pages:

- `https://www.namc.co.za/careers/advertised-vacancies/`
- `https://www.agriseta.co.za/vacancies-2/`
- `https://www.agriseta.co.za/funded-learning-programmes/`
- `https://www.arc.agric.za/Pages/Careers/Internship-Programme.aspx`
- `https://www.arc.agric.za/Pages/Careers/PDP-and-Graduate-Placement.aspx`
- `https://www.nda.gov.za/index.php/vacancies`

It reads only the configured page and same-host PDF/DOCX links identified in vacancy-related page context. It checks each host's `robots.txt`, follows only bounded same-host redirects, validates TLS normally, limits response sizes and document count, and spaces requests by at least one second or the robots crawl delay. It never follows external application links; those are retained only when explicitly linked as an application portal within that advert's page context. Data absent from the source stays absent. Unreadable/uncertain adverts are not published.

The backend runs discovery independently of the mobile app. `OPPORTUNITY_DISCOVERY_INTERVAL_HOURS` sets the scheduler interval (default 12; accepted range 1–168). After the API listeners start, the scheduler starts one discovery run immediately and then runs at the configured interval. Each source is still subject to its own poll interval and last-checked time, so an immediate scheduler run does not override source polling limits. PostgreSQL advisory locking prevents overlapping runs across server processes. Requests retry transient network/429/5xx failures up to three times, while respecting robots.txt, crawl delay and host request spacing.

To exercise parsing and publication eligibility without external network access or database writes, run `npm run test:discovery-safe` from `server/`. The command uses mocked source/document responses and test-only candidate objects; it does not call the admin trigger, the database-backed import service, or publish records. Regular automated coverage is available with `npm test`.

### Deployment-controlled source onboarding

Set `OPPORTUNITY_DISCOVERY_CONFIG_PATH` to an absolute path for a deployment-managed JSON file. If it is unset, there are no deployment-managed discovery sources. The example file `config/discovery-sources.example.json` intentionally contains an empty source list. A configured source key resolves to its exact HTTPS URL and adapter in the code allowlist; deployment JSON cannot supply arbitrary URLs. Configuration changes take effect at startup and are re-read before subsequent scheduled runs. Configured rows are upserted idempotently with no user as creator. Removing a deployment-managed source disables and revokes its access approval; unrelated source rows are not changed. Scheduled runs only select the deployment-configured source URLs, not arbitrary enabled rows.

Automatic publishing is gated by `AUTOMATIC_OPPORTUNITY_PUBLISHING`. It defaults to `false`; only the exact values `true` and `false` are accepted when set. Set it to `true` only after a source's permission scope, publisher identity, and republication rights have been independently verified. An unset, empty, or `false` value allows discovery and candidate assessment but holds otherwise-publishable candidates; it does not affect existing published opportunities or ordinary organisation publishing restrictions. Invalid non-empty values fail server configuration at startup.

Example (do not enable until permission has been independently confirmed):

```json
{
  "version": 1,
  "sources": [
    {
      "key": "doa-vacancies",
      "enabled": false,
      "pollIntervalMinutes": 720
    }
  ]
}
```

An enabled source must include permission evidence:

```json
{
  "key": "doa-vacancies",
  "enabled": true,
  "pollIntervalMinutes": 720,
  "permission": {
    "basis": "written_permission",
    "scope": ["collection", "republication", "attribution", "polling"],
    "evidenceUrl": "https://official.example/permission-record",
    "reviewedBy": "Responsible reviewer",
    "reviewedAt": "2026-11-09T12:00:00.000Z",
    "expiresAt": "2027-11-09T12:00:00.000Z"
  }
}
```

Supported `basis` values for the current HTML sources are `written_permission` and `open_license`. This is a deployment attestation, not a legal determination: a responsible operator must verify that the evidence actually authorizes the chosen automated access, reuse, attribution, and polling before setting `enabled` to true. A robots.txt allow rule alone is not permission. Missing, invalid, expired, or future-dated permission evidence fails closed. The source config cannot enable an adapter that is not in the code allowlist.

Qualifying candidates are automatically published by the server-side scheduler without a learner or administrator session. A deterministic decision service records `publish`, `hold`, or `reject`, the candidate/source identity, validation results, reason codes, and decision time. Publication requires an enabled, unpaused source with non-expired permission evidence covering collection, republication, attribution, and polling; safe original and application URLs; complete required information; a reliable category; a future closing date; and no duplicate. Incomplete or ambiguous candidates are held in the internal exception queue. Definite permission, URL, withdrawal, expiry, or duplicate failures are rejected. Newly published opportunities remain `unverified`; deterministic checks and the simulated assessment are not proof of authenticity.

Changed adverts are revalidated. A held or rejected change closes its previously published opportunity until a later source update passes validation; source outages alone do not close listings. Explicit withdrawal/cancellation state closes a linked listing. The system does not infer withdrawals from a missing advert. Expired published listings are closed during scheduler runs. Feed adapters retry transient requests up to three times with bounded `Retry-After` delays. A global circuit breaker pauses scheduled discovery after three recent consecutive source failures; each source can also be paused independently. Run history and source status provide health/error summaries.

As of the source review on 9 November 2026, no reviewed organisation had a confirmed content-reuse permission for automatic publication. NAMC and AgriSETA expose general site RSS feeds, not dedicated vacancy feeds; their existence is not permission to republish and does not guarantee complete opportunity fields. ARC programme pages link to external recruitment portals that are outside the current same-host adapter. Land Bank’s current careers page is evergreen rather than an active advert feed, and its robots.txt request returned 404. The Department of Agriculture page exposes same-host advert documents, but its robots.txt sitemap references an anomalous `bad3.agric.za` host; do not follow that sitemap. These sources must stay disabled until a responsible operator confirms both a valid access method and republication rights. The protected admin source APIs remain available, but scheduled discovery does not depend on an admin account.

The adapter intentionally does not fetch application portals, infer removed listings from absence on a page, or claim that a third-party application endpoint is reachable. These pages are not represented as complete, authoritative snapshots. HTML discovery remains restricted to the code allowlist. Deployment-managed scheduled discovery is configured through `OPPORTUNITY_DISCOVERY_CONFIG_PATH`; it accepts the allowlisted HTML `sources` plus explicit `feedSources` entries with `sourceType` set to `api` or `rss`, an HTTPS URL, and an in-date permission attestation. JSON APIs must return an array or an `items`/`opportunities` array with the documented opportunity fields; RSS/Atom feeds use standard item/entry fields. Feed requests are HTTPS-only, do not follow redirects, pin requests to a resolved public IPv4 address, and apply response size and timeout limits. Feed item and application URLs are data only; the adapter does not fetch them. No source is enabled by the committed example configuration. Do not configure permission evidence or enable a source until its owner and reuse terms have been verified.

The admin candidate-list API may show a **Demo AI Assessment — simulated** result calculated on demand. It is not genuine AI and does not verify a source, organisation, or opportunity; it is not evidence used to assert authenticity. The decision engine relies on deterministic checks and never invents missing details.

The mobile reviewer screen and its Profile navigation link have been removed. Protected administrator discovery APIs remain available for source management and internal exception handling, but ordinary automatic publication does not depend on administrator approval. Per-source `paused` is an operational override that persists across restarts; deployment config can still disable a source. The public `/api/opportunities` API remains the only feed used by existing Explore and matching features, and it returns only published, unexpired listings.

`test/discovery-decision.test.ts` exercises the deterministic automatic decision and injected system-owned publishing operation without a user session. `test/feed-discovery-adapter.test.ts` covers retries and explicit withdrawal state. The existing `test/discovery-e2e-harness.test.ts` is an isolated in-memory legacy exception/review harness; neither it nor the unit tests connect to a database or invoke the production database-backed discovery/public routes. They are not evidence that a live source is authorized or operational.

The `opportunities` and `opportunity_discovery_candidates` records include opening date, benefits, and application instructions. Migration `0007_opportunity_details.sql` introduced those columns. Migration `0008_automatic_discovery_publication.sql` adds source permission identity/scope/expiry and pause fields, candidate decision audit fields, withdrawal state, and the `auto_published` candidate status. These migrations must be reviewed and applied in order before deploying code that reads or writes these fields. This work did not connect to a database or apply migrations.

The scheduler runs inside the deployed backend process; continuous discovery therefore requires a continuously running backend worker/process, a deployed database with migrations applied, and a deployment-managed source config containing independently verified permission evidence. No source is enabled by the committed example configuration, and no live source was tested or authorized in this change. Do not copy illustrative permission values into production.

For a manual read-only database readiness check, use a protected SQL client/session configured for the AgriOpportunity3 Neon project and verify the project and branch in the Neon console before connecting. Do not copy or print the connection string. Execute only this read-only check:

```sql
BEGIN TRANSACTION READ ONLY;
SELECT current_database(), current_schema();
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN (
    'opportunities',
    'opportunity_sources',
    'opportunity_discovery_candidates',
    'opportunity_discovery_runs'
  )
ORDER BY table_name;
SELECT table_name, column_name, data_type, udt_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN (
    'opportunities',
    'opportunity_sources',
    'opportunity_discovery_candidates',
    'opportunity_discovery_runs'
  )
ORDER BY table_name, ordinal_position;
ROLLBACK;
```

Confirm the fields match `src/db/schema/opportunities.ts`, `src/db/schema/opportunity-discovery.ts`, and `src/db/schema/opportunity-discovery-candidates.ts`, including `advert_url`, source/status flags, run counts/timestamps, and candidate provenance/verification fields. Do not run migrations or data-changing statements for this check.

The discovery routes remain protected by authentication and the `admin` role. Do not bypass these checks; account promotion is a separate, explicitly authorized operation.

## Expo API base URL

Set `EXPO_PUBLIC_API_BASE_URL` in the mobile app environment:

- Browser development: `http://localhost:3000` (set the backend `WEB_ORIGIN` to `http://localhost:8081`; run the mobile app with `npm run web`, which reports a conflict if port 8081 is occupied).
- Android emulator: `http://10.0.2.2:3000`.
- Physical Android device: the development computer's reachable LAN address, with port `3000` allowed.
- Production: the deployed HTTPS API origin.

Native access and refresh tokens are stored using Expo SecureStore. Browser sessions use HttpOnly cookies and are not stored in local storage.
