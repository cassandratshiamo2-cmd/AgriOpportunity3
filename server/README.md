# AgriOpportunity3 API

The server is an Express/TypeScript API using PostgreSQL, Drizzle ORM, Argon2id password hashing, Zod request validation, and signed JWT access tokens.

## Local setup

1. Copy `.env.example` to `.env` and set `DATABASE_URL` to the AgriOpportunity3 database. Never copy credentials from the earlier project.
2. Set a random `ACCESS_TOKEN_SECRET` with at least 32 bytes and configure `ACCESS_TOKEN_ISSUER`, `ACCESS_TOKEN_AUDIENCE`, and `ACCESS_TOKEN_TTL`.
3. Configure `WEB_ORIGIN=http://localhost:8081` for local browser authentication. If opening Expo at `http://127.0.0.1:8081`, also configure `WEB_ADDITIONAL_ORIGINS=http://127.0.0.1:8081`. The development API allows only configured origins; Expo web must run on port 8081. Local HTTP is allowed only for loopback origins in non-production. Production browser sessions require HTTPS.
4. Install packages with `npm install`.
5. Apply reviewed schema migrations with `npm run db:migrate`.
6. Start the server with `npm run dev`.

The active migration directory is `drizzle-v2/`. Its baseline and subsequent migrations only create or add schema objects. The original four migration files under `drizzle/` are retained unchanged as legacy history and are not run by the current config: legacy migration `0003` drops the original email constraint, so it must not be replayed. The fresh target baseline is generated from the current schema instead.

The `__drizzle_migrations` history is stored in the `drizzle` schema. Before migrating a different environment, verify its database and branch identity; `DATABASE_URL` is used only when `MIGRATION_DATABASE_URL` is not supplied.

## Authentication and account management

- `POST /api/auth/register` creates a user account and stores a normalized email, Argon2id password hash, full name in the profile, privacy consent, consent timestamp, and notice version. Account/profile/native-session creation is transactional. User registration always assigns the `user` role.
- Public administrator registration is disabled by default. Set the backend-only `ALLOW_PUBLIC_ADMIN_REGISTRATION=true` to enable `POST /api/auth/admin/register` and, for the browser client, `POST /api/auth/web/admin/register`. The server assigns the `admin` role; client-supplied roles are rejected. Both endpoints reuse registration validation, duplicate-email handling, and rate limits, and emit audit events without logging email addresses or passwords. `GET /api/auth/admin-registration-status` exposes only whether registration is enabled so the mobile UI can fail closed; it does not expose environment secrets.
- `POST /api/auth/login` issues a short-lived access token and a rotating 30-day refresh token.
- `POST /api/auth/refresh` rotates the refresh token. Only a hash is stored in the database.
- `GET /api/auth/me` validates the access token and the current user.
- `POST /api/auth/logout` revokes the access token and refresh session.
- Browser routes use HttpOnly cookies and CSRF/origin checks: `/api/auth/web/register`, `/api/auth/web/login`, `/api/auth/web/logout`.

When public registration is disabled (the default), create an administrator by registering a user account and using the explicit promotion command against the configured database:

```powershell
npm run admin:promote -- administrator@example.com
```

For controlled mentor testing, set `ALLOW_PUBLIC_ADMIN_REGISTRATION=true` on the backend, restart it, and use the Administrator Registration screen. Set it back to `false` after testing; do not enable public administrator registration in production unless intentionally required.

The command refuses to proceed unless the expected database name, Neon project ID, and branch ID in `.env` match the connected database. After promotion, administrators can create organizations and manage all opportunity listings. Only administrators can create, edit, publish, unpublish, or archive opportunities.

## Data APIs

- Opportunities: `GET /api/opportunities` (full-text search across title, organisation, description, location, and category; category/location/date filters; relevance, closing-date, and newest sorting; pagination), `GET /api/opportunities/:id`, `GET /api/opportunities/recommended` (the same filters applied to the authenticated user’s weighted matches), authenticated `POST/PATCH /api/opportunities`. Optional query parameters include `search`, `category`, `location`, `closingAfter`, `closingBefore`, and `sort` (`relevance` with a search, `closingDate`, or `newest`). Public feeds and recommendations include only published listings that have not expired.
- Profile: authenticated `GET/PATCH /api/profile`.
- Saved opportunities: authenticated `GET/POST/DELETE /api/saved-opportunities`.
- Application tracker: authenticated `GET/POST/PATCH /api/applications`, `PUT /api/applications/:id/checklist`.
- Notifications: authenticated `GET /api/notifications`, `PATCH /api/notifications/read-all`, `PATCH /api/notifications/:id/read`.
- Organization membership: authenticated `GET/POST /api/organizations`, `POST /api/organizations/:id/members` (creation is administrator-only).
- Opportunity discovery: disabled in the active application. Discovery routes are not mounted; the dashboard offers only manual opportunity management and creation. Discovery tables and legacy implementation remain dormant and are not deleted.
- Health: `GET /api/health` performs a database connectivity check.

The learner feed contains only manually managed database listings. Application statuses are user-reported; they do not submit applications externally. Notifications are in-app database records only; no push delivery service is configured.
The mobile Application tracker is available from the Profile screen and opportunity details; checklist tasks are user-authored and stored per authenticated application.

Recommendations are calculated from the authenticated user's current profile and published, non-expired opportunities. The response includes a 0–100 weighted profile-match score and the matching profile signals; a match is not an eligibility decision. The model weights field of study at 25%, education at 20%, skills at 20%, interests at 15%, location at 15%, and institution at 5%, normalizing over populated profile criteria. Authenticated Explore can request `includeUnmatched=true` with `page` and `pageSize` to score every published listing while retaining the public listing order. Profile edits are persisted before the mobile Home and Explore recommendation views refresh.

### Legacy automated discovery implementation (inactive)

Automated discovery has been disabled. The active server does not mount discovery routes, start source bootstrap or polling, or create discovery candidates. The Administrator Dashboard has no Review Queue or URL discovery page. The legacy code and database structures below are retained dormant; do not treat these notes or configuration examples as active features. Every new opportunity must be created through the manual administrator workflow.

The HTML adapter is restricted to these exact official source pages:

- `https://www.namc.co.za/careers/advertised-vacancies/`
- `https://www.agriseta.co.za/vacancies-2/`
- `https://www.agriseta.co.za/funded-learning-programmes/`
- `https://www.arc.agric.za/Pages/Careers/Internship-Programme.aspx`
- `https://www.arc.agric.za/Pages/Careers/PDP-and-Graduate-Placement.aspx`
- `https://www.nda.gov.za/index.php/vacancies`

It reads only the configured page and same-host PDF/DOCX links identified in vacancy-related page context. It checks each host's `robots.txt`, follows only bounded same-host redirects, validates TLS normally, limits response sizes and document count, and spaces requests by at least one second or the robots crawl delay. It never follows external application links; those are retained only when explicitly linked as an application portal within that advert's page context. It stores extracted facts and a short metadata-only description, not the full advertisement text. Unreadable or uncertain fields remain absent and require administrator review.

### Legacy assisted opportunity discovery (inactive)

The Review Queue's **Discover opportunity from URL** action submits an administrator-provided HTTPS URL to `POST /api/admin/discovery/candidates/from-url`. The one-time fetch rejects unsafe/private destinations, resolves and pins public IPv4 addresses, validates TLS normally, honors `robots.txt`, limits time/response size, and permits only bounded same-host redirects. It reads public HTML, PDF, and DOCX pages; it never fetches external application links and omits extracted application URLs that do not resolve only to public addresses. Generic opportunity listing pages and pages containing multiple structured job postings are rejected rather than combining facts from different opportunities.

Successful extractions reuse the existing validation, deduplication, candidate table, and Review Queue. The source row is manual, paused, disabled, and not access-approved, so scheduled discovery cannot poll it. A candidate remains unpublished and unverified; administrators must check the source, extracted facts, and reuse suitability, edit or reject as needed, and explicitly approve before a verified listing can be published. A robots allow rule permits access only; it is not a content-reuse licence. Missing or uncertain fields are surfaced to the reviewer.

The former backend scheduler and source bootstrap are no longer started by the API entry point. The interval, source polling, and adapter behavior described below are historical implementation details only.

To exercise parsing and publication eligibility without external network access or database writes, run `npm run test:discovery-safe` from `server/`. The command uses mocked source/document responses and test-only candidate objects; it does not call the admin trigger, the database-backed import service, or publish records. Regular automated coverage is available with `npm test`.

### Legacy deployment-controlled source onboarding (inactive)

Set `OPPORTUNITY_DISCOVERY_CONFIG_PATH` to an absolute path for a deployment-managed JSON file. If it is unset, there are no deployment-managed discovery sources. The example file `config/discovery-sources.example.json` intentionally contains an empty source list. A configured source key resolves to its exact HTTPS URL and adapter in the code allowlist; deployment JSON cannot supply arbitrary URLs. Configuration changes take effect at startup and are re-read before subsequent scheduled runs. Configured rows are upserted idempotently with no user as creator. Removing a deployment-managed source disables and revokes its access approval; unrelated source rows are not changed. Scheduled runs only select the deployment-configured source URLs, not arbitrary enabled rows.

The discovery approval workflow is not exposed by the active server. Manual administrator opportunity creation, editing, verification, publishing, unpublishing, and archiving continue through `/api/admin/opportunities`.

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
    "scope": ["access", "extraction", "storage", "republication", "attribution", "polling"],
    "permittedContent": ["Bursary", "Internship"],
    "evidenceUrl": "https://official.example/permission-record",
    "reviewedBy": "Responsible reviewer",
    "reviewedAt": "2026-11-09T12:00:00.000Z",
    "validFrom": "2026-11-09T12:00:00.000Z",
    "expiresAt": "2027-11-09T12:00:00.000Z"
  }
}
```

Supported `basis` values are `written_permission` and `open_license`. Each action in `scope` must be explicitly present, and `permittedContent` limits which opportunity categories may be retained or approved. `reviewedAt` and `validFrom` must not be in the future; an expired permission fails closed. This is a deployment attestation, not a legal determination: a responsible operator must verify that the evidence actually authorizes the chosen automated access, reuse, attribution, and polling before setting `enabled` to true. A robots.txt allow rule alone is not permission. Manual source APIs use the same permission checks; structured details are stored in the existing `access_notes` field, while scope, evidence URL, and expiry use existing source columns. The source config cannot enable an adapter that is not in the code allowlist.

The discovery service records the candidate/source identity, validation results, reason codes, and decision time. All eligible candidates remain pending review; incomplete or ambiguous records display their missing fields and warnings. Administrators must verify the official source and advert, correct candidate data as needed, and explicitly approve before a verified listing is published. Definite permission, URL, withdrawal, expiry, or duplicate failures are rejected or marked for review and never appear in the public marketplace. The queue identifies changed, expired, and withdrawn candidates and their linked listing; approval is disabled for withdrawn or expired candidates and revalidated against current source permission on the server.

Discovery and candidate reassessment do not create, close, or update published opportunities. Changed and withdrawn adverts are flagged for administrator review, and a withdrawn candidate cannot be approved. The system does not infer withdrawals from a missing advert, and source outages alone do not close listings. Learner-facing queries continue to exclude expired published opportunities; any expiry lifecycle is separate from discovery. Feed adapters retry transient requests up to three times with bounded `Retry-After` delays. HTML requests resolve and pin public IPv4 addresses before connecting, reject mixed public/private DNS answers, and revalidate every redirect. Each source is checked only after its configured polling interval has elapsed, even if the scheduler runs more often. Candidate-level failures and adapter warnings are retained in run details as partial outcomes while remaining candidates and sources continue. A global circuit breaker pauses scheduled discovery after three recent consecutive source failures; each source can also be paused independently. Run history and source status provide health/error summaries.

No source is enabled in the committed configuration, and no reuse permission has been attested in the live database. On 12 November 2026, the Department of Agriculture vacancies page listed the 2027 bursary advert and its robots.txt allowed `/`; the advert's visible closing date is 30 September 2026, so it is expired. The backend's normal TLS client rejected the PDF host certificate with `UNABLE_TO_VERIFY_LEAF_SIGNATURE`; TLS verification was not bypassed. The existing allowlisted NAMC source was fetched by the real adapter: its robots.txt disallows `/wp-admin/`, and the 12 November page yielded three same-host advert candidates, including the Economist: Smallholder Market Access Research position closing 13 November 2026. Its PDF was machine-readable and the adapter extracted the title, Pretoria location, closing date, eligibility/education and skills fields, online-application instruction, and official portal URL. The NAMC site shows a copyright/all-rights-reserved notice but no explicit open reuse license was found. These facts establish public availability and robots policy, not permission to collect and republish. Do not enable or import a source until a responsible operator verifies and records the applicable access and reuse rights.

The adapter intentionally does not fetch application portals, infer removed listings from absence on a page, or claim that a third-party application endpoint is reachable. These pages are not represented as complete, authoritative snapshots. HTML discovery remains restricted to the code allowlist. Deployment-managed scheduled discovery is configured through `OPPORTUNITY_DISCOVERY_CONFIG_PATH`; it accepts the allowlisted HTML `sources` plus explicit `feedSources` entries with `sourceType` set to `api` or `rss`, an HTTPS URL, and an in-date permission attestation. JSON APIs must return an array or an `items`/`opportunities` array with the documented opportunity fields; RSS/Atom feeds use standard item/entry fields. Feed requests are HTTPS-only, do not follow redirects, pin requests to a resolved public IPv4 address, and apply response size and timeout limits. Feed item and application URLs are data only; the adapter does not fetch them. No source is enabled by the committed example configuration. Do not configure permission evidence or enable a source until its owner and reuse terms have been verified.

The admin candidate-list API may show a **Demo AI Assessment — simulated** result calculated on demand. It is not genuine AI and does not verify a source, organisation, or opportunity; it is not evidence used to assert authenticity. The decision engine relies on deterministic checks and never invents missing details.

The protected review queue and source APIs require the administrator role. Per-source `paused` is an operational override that persists across restarts; deployment config can still disable a source. The public `/api/opportunities` API remains the only feed used by existing Explore and matching features, and it returns only published, unexpired listings.

`test/discovery-decision.test.ts` exercises the deterministic automatic decision and injected system-owned publishing operation without a user session. `test/feed-discovery-adapter.test.ts` covers retries and explicit withdrawal state. The existing `test/discovery-e2e-harness.test.ts` is an isolated in-memory legacy exception/review harness; neither it nor the unit tests connect to a database or invoke the production database-backed discovery/public routes. They are not evidence that a live source is authorized or operational.

The `opportunities` and `opportunity_discovery_candidates` records include opening date, benefits, and application instructions. Migration `0007_opportunity_details.sql` introduced those columns. Migration `0008_automatic_discovery_publication.sql` adds source permission identity/scope/expiry and pause fields, candidate decision audit fields, withdrawal state, and a legacy `auto_published` status value (the current workflow does not use it). A read-only identity check verified the configured Neon project/branch and found migrations through `0008`; all four discovery/opportunity tables exist, with zero source rows and zero candidate rows. No migrations or data-changing statements were run during this task.

The scheduler and source synchronization implementation described in the historical notes is dormant; the active server does not invoke it. No external discovery worker is part of the manual-only application.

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

No discovery routes are mounted. Manual opportunity management remains protected by authentication and the `admin` role; account promotion is a separate, explicitly authorized operation.

## Expo API base URL

Set `EXPO_PUBLIC_API_BASE_URL` in the mobile app environment:

- Browser development: `http://localhost:3000` (set the backend `WEB_ORIGIN` to `http://localhost:8081`; run the mobile app with `npm run web`, which reports a conflict if port 8081 is occupied).
- Android emulator: `http://10.0.2.2:3000`.
- Physical Android device: the development computer's reachable LAN address, with port `3000` allowed.
- Production: the deployed HTTPS API origin.

Native access and refresh tokens are stored using Expo SecureStore. Browser sessions use HttpOnly cookies and are not stored in local storage.
