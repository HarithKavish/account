# HarithKavish Account Platform

The account lifecycle system for the HarithKavish ecosystem.

**Production domain:** https://account.harithkavish.com

> **Deployment status:** deployed and serving. `account.harithkavish.com`
> returns this application, verified against the production database. The
> earlier note that DNS had not been cut over is no longer true.

---

## Contents

- [Purpose](#purpose)
- [Account Platform vs Auth Platform](#account-platform-vs-auth-platform)
- [Architecture](#architecture)
- [Data model](#data-model)
- [Account creation](#account-creation)
- [The operator console API](#the-operator-console-api)
- [Signing out](#signing-out)
- [Security](#security)
- [Rate limiting](#rate-limiting)
- [Technology stack](#technology-stack)
- [Development](#development)
- [Environment variables](#environment-variables)
- [Deployment](#deployment)
- [Backups](#backups)
- [Project status](#project-status)
- [Roadmap](#roadmap)

---

## Architecture, in one line

This platform and `auth.harithkavish.com` are **one deployable at this origin**,
with the ownership boundary between them kept in the code. The reasoning is
[§0.5 and §15 of the canonical contract](docs/account-auth-canonical-contract.md).

## Purpose

This platform owns the **account lifecycle** for HarithKavish:

- Account creation
- Account profile management
- Account credential management (storing and changing credentials)
- Account deletion and lifecycle state
- Persistent account identity

It is intentionally **separate** from authentication.

---

## Account Platform vs Auth Platform

| | **Account Platform** (this repo) | **Auth Platform** (separate) |
| --- | --- | --- |
| Domain | `account.harithkavish.com` | `auth.harithkavish.com` |
| Owns | Account lifecycle and identity data | Authentication, login, sessions |
| Database | `users`, `account_events` | Its own, separate |
| Has a login? | **No** | Yes |

**The Account Platform does not provide login.** There is intentionally no
`/login` route, no session table, no session cookie, and no auth middleware.

Authentication belongs to `auth.harithkavish.com`. Future HarithKavish products
— Forge, Nexus, VR — will use the Auth Platform to sign users in rather than
implementing their own login.

The password hash is stored **here**, because an account's credentials are
lifecycle data owned by the account. The *act* of authenticating with those
credentials belongs to the Auth Platform.

> **Authentication integration is a separate development track and is not
> complete.** No contract between the two platforms has been finalised, and
> nothing in this repository communicates with `auth.harithkavish.com`.

### Not to be added to this repository

- A login page, sign-in form, or session-establishing flow
- Session tables, session cookies, or authentication middleware
- A WebAuthn implementation
- Anything duplicating the Auth Platform's responsibilities

---

## Architecture

```
User
  │
  ▼
account.harithkavish.com
  │
  ├── Account Web Application      Next.js App Router (React 19)
  │
  ├── Account Backend              Next.js Server Actions
  │
  └── PostgreSQL                   accounts, and the invite requests
```

There is no separate backend service. The "backend" is Next.js Server Actions
running on the server, which is why the application can no longer be exported as
a static site.

### Database separation

Production is a Supabase project that holds accounts and nothing else. This keeps
Account Platform data separate from data the Auth Platform will hold later, in line
with the platform separation above.

### The database can move

Nothing in the app depends on who hosts its database. It speaks plain PostgreSQL
through the `pg` driver, so moving is two connection strings and a copy:

1. Put the new database's strings in `DATABASE_URL` and `DATABASE_URL_UNPOOLED`.
2. `npm run db:migrate:deploy` with `VERCEL_ENV=production` creates the tables.
3. `npx tsx scripts/copy-database.mts`, with the old database in
   `SOURCE_DATABASE_URL`, copies every row in one transaction. It refuses a target
   that already has data, and undoes everything unless each table reads back the
   same. The old database is only read.

Production moved from Neon to Supabase this way on 31 December 2026, and the accounts
made before that were merged in on 1 January 2027. The app reaches Supabase directly
rather than through Vercel's integration, with its own role; Supabase's public API
roles can reach none of the tables. The old database, the `production` branch of the
Neon project `harithkavish`, is kept unused until at least February 2027.

### Development vs production

| | Local development | Production |
| --- | --- | --- |
| Host | Neon, branch `dev` | Supabase, project `harithkavish-account` |
| Database | `account` | `postgres` |
| Credentials live in | `.env.local` (gitignored) | Vercel environment variables |

Production credentials are deliberately **not** present in `.env.local`. Local
development cannot reach the production database.

The `dev` branch was created from `production`, so it starts as a copy-on-write
snapshot of the schema and the data at that moment. Writing to it does not
affect production — verified by diffing the production schema and row counts
before and after a test on `dev`.

Run `npm run env:check` to confirm which branch you are pointed at, and
`npm run db:schema` to print a database's structure and row counts.

### Module layout

```
app/
  page.tsx              Entry point
  request_invite/       Asking the owner for an account
  complete_account/     Where the emailed link leads: a password, and the account
  open_store/           Sends somebody who came from the Store app back to it
  api/invites/          The requests and their answers, for My Life through the hub
  approved/             Who may create an account; owner only
  account/, settings/, security/, delete/    Management UI
components/
  pending-auth.tsx      The Account/Auth boundary, made visible in the UI
lib/
  account/
    invites.ts          Requests, answers, and the account made from a link
    service.ts          isUserIdAvailable()
    approved.ts         The addresses that may create an account
    password.ts         Argon2id hashing and verification
    rate-limit.ts       Limiter for invite requests, counted in PostgreSQL
    validation.ts       Shared rules; authoritative on the server
    types.ts            Domain types
  email/                Sending through Resend, and the two emails
  env.ts                Environment contract and validation (no file loading)
  env-cli.ts            Env loading for CLI tooling, via @next/env
  db/
    schema.ts           Drizzle schema
    client.ts           Connection pool + Drizzle instance
    connection.ts       Connection settings and TLS, for the app and the scripts
drizzle/                Generated SQL migrations
scripts/
  env-check.mts         Reports the resolved environment
  verify-approved.mts   Who may join, and how; local database only
```

`lib/db/client.ts`, `lib/account/password.ts` and `lib/account/rate-limit.ts`
import `server-only`, so importing them from a client component is a build
error.

---

## Data model

Defined in `lib/db/schema.ts`; the applied SQL is
`drizzle/0000_youthful_archangel.sql` (one migration applied to date).

### Enums

```
account_status      active | deletion_requested | deleted

account_event_type  account_created | profile_updated | password_changed
                    account_deletion_requested | account_deletion_cancelled
                    account_deleted
```

### `users`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | Internal identifier, `gen_random_uuid()`. Never used as a login identity |
| `user_id` | `text` NOT NULL | Public login identifier chosen by the user. Stored lowercase |
| `password_hash` | `text` NOT NULL | Argon2id encoded hash |
| `first_name` | `text` NOT NULL | |
| `last_name` | `text` NOT NULL | |
| `status` | `account_status` NOT NULL | Defaults to `active` |
| `created_at` | `timestamptz` NOT NULL | Defaults to `now()` |
| `updated_at` | `timestamptz` NOT NULL | Defaults to `now()` |
| `deletion_requested_at` | `timestamptz` NULL | Set when deletion is requested |
| `deleted_at` | `timestamptz` NULL | Set when the account is destroyed or tombstoned |

Indexes:

- `users_user_id_unique` — **UNIQUE** on `user_id`
- `users_status_idx` — on `status`

The internal `id` and the public `user_id` are deliberately distinct. The
internal UUID is never exposed as the user's login identity.

The `status`, `deletion_requested_at` and `deleted_at` columns exist so a
deletion can be recorded and confirmed before the record is destroyed. The
deletion workflow that would use them is **not implemented** — see
[Project status](#project-status).

### `account_events`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | `gen_random_uuid()` |
| `user_id` | `uuid` NULL | FK → `users.id`, **ON DELETE SET NULL** |
| `type` | `account_event_type` NOT NULL | |
| `occurred_at` | `timestamptz` NOT NULL | Defaults to `now()` |
| `metadata` | `jsonb` NULL | Non-sensitive context only |

Index: `account_events_user_id_idx` on `user_id`.

The FK is nullable with `ON DELETE SET NULL` so deleting an account does not
remove its audit trail, while the trail retains no copy of the identity.
**No credential material is ever written to `metadata`.**

### Tables that intentionally do not exist

- **No session table.** Sessions belong to the Auth Platform.
- **No `passkeys` table.** Passkey storage is deferred until the Account/Auth
  contract defines which platform registers credentials and which verifies them.

---

## Account creation

An account is made in one of two ways: by signing in with Google, or from the
link emailed after the owner accepts a request. Both need an approved address; see
[Who can create an account](#who-can-create-an-account). The link's form asks only
for a password, shows the address it was sent to, and signs the person in.

### Validation rules

Defined in `lib/account/validation.ts` and applied on the server:

| Field | Rule |
| --- | --- |
| First / last name | Required, max 60 characters |
| User ID | Required, 3–64 characters, `^[a-z0-9][a-z0-9._+@-]*$` after lowercasing |
| Password | Required, 10–128 characters |
| Confirm password | Must match |

User IDs are normalised to lowercase, so uniqueness is case-insensitive.
Email addresses are valid user IDs.

---

---

## The operator console API

`admin.harithkavish.com` ([HarithKavish/admin](https://github.com/HarithKavish/admin))
is a static page on GitHub Pages that shows every account holder in the
ecosystem. It holds no session and can hold none — the adopt allow-list in
`lib/auth/hosts.ts` exists to keep the Pages sites off `__Host-hk_session` — so
it reads two routes here from the browser, carrying the visitor's own session
cookie.

| Route | Answers |
| --- | --- |
| `GET /api/admin/session` | `200` owner · `403` signed in, not the owner · `401` no session |
| `GET /api/admin/accounts` | The account table, to the owner only |

Both are `GET`. Nothing under `/api/admin` writes, which is why a same-site
request arriving without a CSRF token is harmless: there is no state for it to
change. **Adding a write to this API means adding a token check with it.**

The console is also what surfaced the sign-out defect described under
[Signing out](#signing-out): it counted live sessions, and the count only ever
went up.

### Who may read it

`lib/admin/owner.ts` holds a constant list of addresses — not an environment
variable and not a table, for the reason `lib/oauth/clients.ts` gives for its
client list: a registry that can be edited at runtime is a way to grant access
without review, and what this grants is a view of every account in the
ecosystem. Adding a reader is a deploy.

The address must be **proved**, never merely present. An unproved address is text
somebody typed at sign-up (V27), so matching on one would let anyone reach this
console by typing the owner's address into a new account.

There are two ways an address counts as proved, and both are accepted:

1. `users.email`, with `email_verified_at` set.
2. A `user_identities` row from a **trusted issuer** whose `email_at_link` is the
   address. `TRUSTED_ISSUERS` is Google alone — any issuer can assert any
   address, so "any linked provider" would widen the set of parties who can mint
   proof of ownership of this console from one to however many are configured.

The second is not a convenience. `proveEmail` in `lib/account/connections.ts`
writes `users.email` when a provider is **connected**, but
`resolveFederatedIdentity` does not call it on the path where the link already
exists — so an account whose Google link predates that function keeps a null
address however many times its owner signs in with Google. The proof is real; it
is recorded in the other table. This was not hypothetical: it is what locked the
owner out of the console on first use.

**This is not the lookup V27 forbids.** That rule is about *resolving an account
from* a provider-asserted address — "who owns this address?" — which hands an
account to anyone who can get a provider to assert it. This asks the opposite
question, of an account the session has already identified: "does this account
hold a link asserting the owner's address?" Nothing is resolved, created, or
matched across accounts, and `email_at_link` is only ever written behind the
provider's own `email_verified`, so a non-null value means somebody proved
control of that address at that provider.

### Two linked providers, two different things

`user_identities` holds both, under one schema, with nothing in the row saying
which is which:

| | Can sign someone in | Role |
| --- | --- | --- |
| Google | Yes — the callback resolves an identity and issues a session | `authenticator` |
| Gravatar | **No** — no sign-in branch, refuses without a session already in hand | `connection` |

The distinction lives in the callbacks, so it cannot be derived from the data.
`lib/auth/issuers.ts` writes it down once. A reader that treats every link as a
way in reports that someone can sign in with Gravatar, which is false — and a
security surface must not say false things. **A new provider must be added to
that map when its callback is written**; an unknown issuer is treated as a
connection, so the failure mode is a provider that is under-reported rather than
one credited with powers it does not have.

### A related gap, not closed here

`resolveFederatedIdentity`'s existing-link branch — the ordinary "sign in with
Google" path — does not call `proveEmail`. An account linked to Google before
that function existed therefore never gains a `users.email`, and shows as having
no address anywhere in the product, not only in this console. Calling
`proveEmail` there would close it for everyone. That is a change to sign-in
behaviour rather than to the console, so it is recorded rather than made.

Authority comes from the `__Host-` session and the account row behind it, and
from nothing else. It never comes from `hk.user`: that cookie is scoped to
`.harithkavish.com`, so every subdomain can write it — the Pages sites and
`sites.harithkavish.com`, which publishes other people's pages, included.

### Cross-origin access

`lib/admin/cors.ts` names `https://admin.harithkavish.com` exactly. Never a
`*.harithkavish.com` test — "any subdomain" is "any author who signs up" — and
with `Access-Control-Allow-Credentials` a wildcard is not legal anyway. `Vary:
Origin` is set whether or not the origin was allowed, so a cache cannot hand one
origin's answer to another, and every response is `Cache-Control: no-store`.

The session cookie rides along because `admin` and `auth` are different origins
but the same *site*, so `SameSite=Lax` permits it.

`http://localhost:4173` is admitted only when `NODE_ENV` is not `production`, so
the console can be worked on against a local instance of this service.

### What is never read

`lib/admin/accounts.ts` selects `password_hash`, `code_hash`, `token_hash`,
`public_key` and `credential_id` **nowhere**. They are not filtered out
afterwards — they are never asked for, and each row is assembled field by field,
so a column added to the schema later cannot arrive in a response because nobody
remembered to exclude it. The one credential-adjacent fact it reports is whether
a password is set at all, which is what says whether a person has a way in that
does not depend on a provider.

It is a read across both halves of the deployable — `users`, `user_identities`,
`recovery_codes` and `webauthn_credentials` from the account half, `sessions`
from the authentication half. §15 draws that line for *behaviour*: the halves
must not implement each other. An operator looking at their own service is a
third reader of both, and reads nothing either half would not show the person the
row belongs to.

> The canonical contract does not describe an operator console. This is an
> addition to the deployable that the contract has not been amended for, and it
> is recorded here rather than assumed.

---

## Signing out

One sign-in can leave **two** sessions. The front door establishes one, and a
trip through `/api/session/adopt` establishes a second on the account host —
that is what the handoff is for, because `__Host-hk_session` is host-only and
neither host can see the other's.

A host can only destroy its own session, because a session is a cookie and a
cookie belongs to a host. Signing out used to destroy the session on whichever
host happened to serve the page and stop there, so:

- the person was told they were signed out,
- `hk.user` was cleared, so every surface in the ecosystem agreed,
- and a live session they no longer knew about survived on the other host.

That is the worst shape a sign-out bug can take, and it is why sessions
accumulated rather than being replaced.

`POST /api/auth/signout` now walks the hosts that can hold one. Each destroys
its own session, adds itself to `done`, and hands the browser to the next; the
last redirects to the visitor's destination. The list is fixed and walked
forwards, so each host is visited at most once and the chain cannot loop.

`done` travels in the form rather than in server state: it describes one
browser's trip, not the account's state, and a tampered value can only *shorten*
the chain — which is exactly the old behaviour it replaces, so it grants an
attacker nothing they did not already have.

Signing out still ends **this browser's** sessions, not every session on the
account. `destroyAllSessions` exists for credential changes, where ending
everything is the point.

> Expired session rows are never pruned. Nothing reads them — every query filters
> on `expires_at` — so this is housekeeping rather than correctness, and it is
> not done yet.

## Security

Implemented and verified in this repository:

- **Argon2id password hashing** via `@node-rs/argon2`, at the OWASP floor:
  `memoryCost` 19456 KiB, `timeCost` 2, `parallelism` 1. Parameters are encoded
  in the hash, so they can be raised later without invalidating existing hashes.
- **No plaintext password storage.** The plaintext is never written to the
  database, and errors are logged without the input.
- **Password hashes never reach the client.** The service builds its result
  field by field, so a schema change cannot spread the hash into a response.
- **Database-level uniqueness constraint** on `users.user_id`. The application
  also pre-checks, but only to produce a friendly message — the unique index is
  what holds under concurrent writes, and `23505` is handled.
- **Server-side validation** is authoritative; the client copy exists for speed
  of feedback only.
- **Accounts only for approved addresses** — see
  [Who can create an account](#who-can-create-an-account).
- **Invite request rate limiting**, counted in the database — see below.
- **CSRF protection** for requests and account creation via Next.js Server Actions, which
  verify the request Origin.
- **Audit trail** in `account_events`, carrying no credential material.
- **Parameterised queries** throughout — Drizzle ORM in application code, and
  numbered placeholders in the verification script. No SQL is built by string
  concatenation.
- **`server-only` guards** on the database, password and rate-limit modules.
- **Secrets in environment variables only.** `.env*` is gitignored except
  `.env.example`.
- **Security headers** set in `next.config.ts`: `X-Content-Type-Options`,
  `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`,
  `Strict-Transport-Security`. These require a server, so they take effect once
  the application is deployed to a server host.

Known limitations, stated deliberately:

- **No Content-Security-Policy yet.** It needs a nonce for the inline theme
  script.
- **Anybody can request an invite for somebody else's address.** The answer goes
  to that address, so all it can cause is one email per answer, or one link an
  hour for an address already approved.
- **Older accounts may hold an address nobody proved.** `/approved` marks them.
  Such an address does not sign in and does not block its real owner.
- **HTTPS in production is not yet provided by this application's own
  deployment**, because the application is not deployed. See
  [Deployment](#deployment).

---

## Who can create an account

Only somebody whose email address the owner has approved. The rule lives in
`lib/account/approved.ts` and is asked when an account is about to be created,
never when somebody signs in.

- **With Google:** a known Google account signs in, and a proved address that
  matches an account with a proved address is linked to it, both as before. Only
  then would an account be created, and that needs an approved address which
  Google has proved.
- **With a password:** only from the link emailed to an approved address, which
  proves the address. The link is 32 random bytes, stored as a SHA-256 hash, and
  works once within seven days. Creating the account deletes it in the same
  transaction, so parallel attempts make one account.

The owner keeps the list at `/approved`; for everyone else that page is a 404,
and its actions check the caller themselves. Removing an address stops it from
creating an account, ends an unused link, and leaves an existing account alone.
Deleting an account removes its approval too, so coming back is a new request.

A new account is confirmed by email, and so is a deleted one if its address was
proved.

### Requests

1. `/request_invite`, linked from the login page, stores the address, a message
   and where the person was heading. The reply is the same whether or not the
   address is known. At most 50 requests wait at once.
2. The owner answers in My Life. It reaches `/api/invites` through the Jarvis hub,
   which holds `INVITES_KEY`.
3. The answer is emailed from `no-reply-nexus@harithkavish.com` through Resend.
   A yes approves the address and carries the link. A no deletes the request once
   the email is out, so the person can ask again later. An answer that could not
   be sent stays in the list, and the same answer can be tried again.
4. `/complete_account` asks for a password, creates the account, signs it in and
   sends the person on to the app they started from.

An address that is already approved is sent its link at once, without a decision.

A new database has no approved addresses, so nobody can join until the owner
signs in with Google and approves somebody.

---

## Rate limiting

Invite requests and password sign-ins are rate limited to protect against automated
abuse. Creating an account needs a link nobody can guess, so it is not counted.

- **Store:** the `signup_limits` table in the account database, so the limit
  needs no service that can disappear on its own.
- **Algorithm:** a fixed window, counted in one atomic statement.
- **Limit, per 10 minutes:** 5 requests from one IP; 20 sign-ins from one IP, and 100
  to one email or user ID from anywhere. Filling the last one shuts the password out
  for the rest of the window, but not a passkey or Google.
- **Key:** a hash of the environment and the name typed, or the client IP (leftmost
  `x-forwarded-for` entry, or `x-real-ip`), keyed with the database connection
  string. The address itself is never stored, and the table alone cannot give it
  back. Rows are removed by the next attempt after their window ends.
- **Ordering:** the limit is checked before anything is read or stored.
- **Failure mode: closed.** If the count cannot be made, the request is
  **refused** with a message rather than proceeding unprotected.

---

## Technology stack

Read from `package.json` and project configuration.

| Layer | Technology |
| --- | --- |
| Runtime | Node.js 22.x (pinned via `engines` and `.nvmrc`) |
| Framework | Next.js 16.3.0 (App Router, Turbopack) |
| UI | React 19.2.8, TypeScript 5 |
| Styling | Plain CSS with custom properties (`app/globals.css`) — no CSS framework |
| Database | PostgreSQL (see *The database can move*) |
| Database driver | `pg` |
| ORM / migrations | `drizzle-orm` 0.45, `drizzle-kit` 0.31 |
| Password hashing | `@node-rs/argon2` 2.0 |
| Server boundary | `server-only` |
| Linting | ESLint 9 with `eslint-config-next` |
| Env loading | `@next/env` — Next's own loader, shared by app and CLI |
| Script runner | `tsx` |

`pg` is the ordinary PostgreSQL driver, not one provider's own. Account creation
writes the user and its audit event in a single interactive transaction, which
the providers' HTTP drivers cannot hold open.

`@node-rs/argon2` is listed in `serverExternalPackages` in `next.config.ts` so
the native module is not bundled.

---

## Development

### Install

```bash
npm install
```

### Configure

```bash
cp .env.example .env.local
```

Fill in the values described in [Environment variables](#environment-variables).

### Database migration

```bash
npm run db:migrate      # apply migrations
npm run db:generate     # regenerate SQL after editing lib/db/schema.ts
npm run db:studio       # browse the database
```

Migrations run against `DATABASE_URL_UNPOOLED`. PgBouncer, which backs the
pooled connection, cannot execute the session-level statements DDL requires.

### Run

```bash
npm run dev             # development server on http://localhost:3000
npm run build           # production build
npm run start           # serve the production build
```

### Checks

```bash
npm run typecheck       # tsc --noEmit
npm run lint            # eslint
npm run env:check       # report which env files loaded and what they point at
npm run db:schema       # print tables, enums, indexes, constraints, row counts
```

The production build requires **no** credentials — nothing connects to the
database at build time. CI enforces this.

### Verification scripts

`npm run verify:approved` checks who may create an account, from the request to
the account. It creates accounts, so it refuses any database that is not local.
It sends no email.

`npm run verify:backup` makes a backup of made-up accounts, restores it into a second
database and compares every table. It runs in memory and needs nothing.

### Continuous integration

`.github/workflows/ci.yml` runs on pushes to `main` and on pull requests:
typecheck, lint, the backup test, then build without credentials.

There is no automated deployment workflow.

---

## Environment variables

Names and placeholders only. **Never commit real values.** See `.env.example`.

```
NEXT_PUBLIC_SITE_URL=https://account.harithkavish.com

DATABASE_URL=postgresql://<user>:<password>@<host>:6543/<database>
DATABASE_URL_UNPOOLED=postgresql://<user>:<password>@<host>:5432/<database>
```

| Variable | Used by | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_SITE_URL` | Metadata | Public; safe to expose |
| `DATABASE_URL` | Running application | **Pooled** connection (port 6543, or a `-pooler` host on Neon) |
| `DATABASE_URL_UNPOOLED` | Migrations, verification script | **Direct** connection |

### Environment loading — one loader, one contract

The application and the CLI tooling must never resolve to different databases.
Three mechanisms enforce that.

**1. A single loader.** Everything that runs outside the Next.js server —
`drizzle.config.ts`, migrations, `env:check`, `verify:account-type` — loads env files
through `lib/env-cli.ts`, which calls `loadEnvConfig` from **`@next/env`**: the
same loader Next.js itself runs at startup.

This matters because Next's precedence is not simply ".env.local then .env" — it
also considers `.env.development[.local]` and `.env.production[.local]`
depending on `NODE_ENV`. A hand-rolled loader reading only two of those files
will eventually disagree with the application. Using Next's own implementation
makes divergence impossible, because there is only one implementation.

`dotenv` is deliberately **not** a dependency, so a second loader cannot be
reintroduced by accident.

**2. A single contract.** `lib/env.ts` defines which variables exist and what
counts as valid. Both the app (`lib/db/client.ts`, `lib/account/rate-limit.ts`)
and the CLI read through it, so they fail identically on bad configuration.

**3. A consistency assertion.** `DATABASE_URL` (pooled, used by the app) and
`DATABASE_URL_UNPOOLED` (direct, used by migrations) are separate strings. If
they ever pointed at different databases, migrations would apply to one database
while the application read another — silently. `assertSameDatabase()` compares
host (ignoring the port and Neon's `-pooler` suffix), database name and user, and refuses to
start on a mismatch.

There is also **no fallback** from one URL to the other. A missing
`DATABASE_URL_UNPOOLED` is an error, not a quiet switch to running migrations
through the pooler.

**Checking what resolved:**

```bash
npm run env:check
```

Prints the env files that were loaded and the database both URLs address —
hosts and database names only, never credentials. `db:migrate` and `verify:account-type` print the same target line, so any
disagreement is visible immediately.

On a deployed host there are no env files; values come from the platform's
environment and the same validation applies.

Any new script that touches the database should import from `lib/env-cli.ts`.

---

## Deployment

### Current state

The application is **deployed to Vercel production** (project
`harithkavish-account`) and verified: account creation through the deployed site
writes to the production database with a real Argon2id hash.

`account.harithkavish.com` is **attached to the Vercel project and ownership is
verified**, but DNS still points at Cloudflare → GitHub Pages, so the domain
continues to serve the previous static build. The cutover is a manual DNS change.

**Remaining manual steps** — see the report from the deploying session:

1. In Cloudflare, replace the `account` record with
   `CNAME account → <value from vercel domains verify>`, set to **DNS-only**
   (grey cloud). Two stacked CDNs break TLS negotiation.
2. Disable GitHub Pages for the repository so the old build cannot return.
3. Connect the GitHub repository in the Vercel dashboard to enable
   push-to-deploy and preview deployments — the CLI cannot do this without the
   Vercel GitHub App being authorised.

### Deployment protection

`ssoProtection` is set to `all_except_custom_domains`: Vercel deployment URLs
(`*.vercel.app`) require Vercel authentication, while the custom domain is
public. That is the intended posture — preview builds are not world-readable,
production is.

### Host

- **Vercel** — chosen for its Node runtime, which `@node-rs/argon2` requires as
  a native module. Node is pinned to 22.x.
- Environment variables are set for the Production environment in the Vercel
  project, separately from local development.

### Environments

| Environment | Database | State |
| --- | --- | --- |
| Local development | Neon `dev` branch | Working |
| Staging | — | Does not exist |
| Production | Supabase project `harithkavish-account` | See deployment status above |

---

## Backups

The free Supabase plan makes no backups, and pauses a project that gets too few
requests. The Cloudflare Worker in `workers/keeper` handles both:

- Every four hours it reads the database, which keeps the project awake.
- The first run of a day also saves a backup in Workers KV, deleted after 30 days.
- A failure is emailed to the owner, and the next run tries again. Nothing warns if
  Cloudflare stops running it at all, so look at the list of backups now and then.

It signs in as `account_backup`, which can only read, and cannot read sessions or
tokens. Those and invite requests are left out of the backup; the list is `LEFT_OUT` in
`workers/keeper/src/snapshot.ts`. Every other table is included, also ones added later.

A backup is an [age](https://age-encryption.org) file around gzip. Cloudflare has only
the public key. **Without the private key the backups are useless, so keep it in two
places.**

`workers/keeper/setup.mts` puts the Worker up; its first lines list the steps. Run
its `deploy` step again after changing anything in `workers/keeper`.

### Restoring

1. List the backups and download one:

   ```bash
   wrangler kv key list --remote --namespace-id <id of account-backups>
   wrangler kv key get --remote --namespace-id <id> accounts/<date>.age > accounts.age
   ```

2. Open it, with the private key in `BACKUP_KEY`. This prints the number of rows and
   changes nothing:

   ```bash
   npx tsx scripts/restore-backup.mts accounts.age
   ```

3. Create the tables in an **empty** database (`npm run db:migrate`) and put its address
   in `DATABASE_URL_UNPOOLED`.
4. Run step 2 again with `--restore`. It keeps nothing unless every table reads back
   the same.
5. Point the app at the new database. Everybody has to sign in again.
6. Delete accounts again that were deleted after the backup was made. Their owners were
   promised that.

---

## Project status

### Implemented

- Account website and product shell
- Real PostgreSQL database, dedicated to accounts
- Daily encrypted backup, with a tested restore
- Schema and one applied migration (`users`, `account_events`, enums, indexes)
- **Real account creation**, persisted to the production database
- Argon2id password hashing
- Server-side validation
- Database-enforced `user_id` uniqueness
- Account creation for approved addresses only, with a page for the owner
- Invites: request, answer by email, account from a one-time link
- Invite request rate limiting
- `account_created` audit event
- Account lifecycle data model, including deletion state columns
- Management UI structure for profile, security and deletion
- CI: typecheck, lint, credential-free build
- Verification script covering the account-creation flow

### Not implemented

- **Authentication** — this platform still performs none
- **Federated sign-in** — specified in the contract (v1.3–v1.5); no code
- **Profile editing** — UI structure exists; the operation needs identity proof
- **Password change** — UI structure exists; needs identity proof
- **Account deletion workflow** — data model and confirmation UI exist, but
  there is deliberately **no deletion endpoint**, as an unauthenticated delete
  would be unsafe
- **Passkeys** — no table, no WebAuthn code. That absence is what let the
  WebAuthn RP ID move to this origin under the contract's §0.5; it is fixed from
  the first registered passkey
- Integration with Forge, Nexus or VR

Every management operation that requires knowing *who is asking* renders an
explicit "Sign-in required" state (`components/pending-auth.tsx`) rather than
implementing a local login. Replacing that component with real data is the
integration work.

### Routes

| Route | Rendering | State |
| --- | --- | --- |
| `/` | Static | Implemented |
| `/request_invite` | Dynamic | **Implemented** — asks the owner for an account |
| `/complete_account` | Dynamic | **Implemented** — creates the account from an emailed link |
| `/open_store` | Dynamic | **Implemented** — back to the Store app |
| `/api/invites` | Dynamic | **Implemented** — requests and answers, for the hub |
| `/approved` | Dynamic | **Implemented** — who may create an account, owner only |
| `/account` | Static | Management overview; pending Auth integration |
| `/settings` | Static | Profile; pending Auth integration |
| `/security` | Static | Password, passkeys, sessions; pending Auth integration |
| `/delete` | Static | Deletion consequences and confirmation; pending Auth integration |
| `/api/admin/session` | Dynamic | **Implemented** — owner verdict for the console |
| `/api/admin/accounts` | Dynamic | **Implemented** — the account table, owner only |
| `/login` | — | **Does not exist, by design** |

---

## Roadmap

All items below are **planned** and none are implemented.

1. **Production deployment** — deploy to Vercel, point the domain, retire the
   stale static build
2. **Account management** — profile editing and password change, once identity
   can be proven
3. **Authentication integration** — define the Account/Auth contract, then
   connect `auth.harithkavish.com`
4. **Passkeys** — design credential storage once the contract determines
   ownership, then implement
5. **Account deletion** — the confirmed, authenticated deletion workflow,
   including telling the Auth Platform to invalidate its state
6. **Forge integration**
7. **Nexus integration**
8. **VR integration**
9. **Standards-based identity** — OAuth 2.0 / OpenID Connect where appropriate,
   owned by the Auth Platform rather than this repository

---

## Documentation principle

This README is the project's source of truth. Anything described as implemented
has been verified against the repository and, where applicable, against the
live database. Anything not implemented is labelled as planned or in progress.

No credentials, tokens, connection strings or real account data appear in this
document.
