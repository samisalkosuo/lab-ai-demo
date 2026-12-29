# Plan: User Authentication via OpenLDAP

## Top-Level Overview

**Goal:** Add user login to the Next.js UI (`ui/`) using the existing pre-configured OpenLDAP
container (`openldap-demo`, already wired into `config.ini` and `aidemo.py`). The entire UI is
gated behind login. Authenticated sessions carry a role (`reader` | `writer`) derived from LDAP
group membership, and all write API routes are additionally guarded by that role. The logged-in
username and a logout button appear in the UI header.

**Scope:**
- ~~Wire OpenLDAP container into `config.ini`/`aidemo.py`~~ — already done
- Add NextAuth.js (Auth.js v5) to the Next.js UI with a Credentials provider that performs an LDAP bind
- Protect all pages and API routes via Next.js middleware
- Surface username + logout in the header
- No self-service registration (users are pre-provisioned in LDAP)
- No changes to Ingestion API, Db2, or LLM providers

**Approach:** NextAuth.js v5 (Auth.js) with a custom Credentials provider that binds to OpenLDAP
using the `ldapts` library (Promise-based, typed). LDAP connection details are hardcoded as
defaults in `ui/lib/config.ts` with `optional(name, default)` so they can be overridden via
environment variables without code changes. Session carries `{ name, role }`. A Next.js
`middleware.ts` redirects unauthenticated requests to `/login`. Write-gated API routes check
`session.user.role === 'writer'` before proceeding.

---

## Known LDAP Values (from `config.ini` and image configuration)

| Item | Value | Source |
|---|---|---|
| Container name | `openldap-demo` | `config.ini` |
| Internal URL (lab network) | `ldap://openldap-demo:1389` | `config.ini` port mapping |
| Admin bind DN | `cn=admin,dc=sirius,dc=com` | **hardcoded in container image** |
| Admin bind password | `passw0rd` | `ENV_LDAP_ADMIN_PASSWORD` in `config.ini` |
| Base DN | `dc=sirius,dc=com` | image configuration |
| Writers group | `cn=admins,ou=groups,dc=sirius,dc=com` | `ENV_LDAP_GROUPS=admins,users` |
| Readers group | `cn=users,ou=groups,dc=sirius,dc=com` | `ENV_LDAP_GROUPS=admins,users` |
| Admin user | `admin` / `STRONGpassw0rd` → role `writer` | `ENV_LDAP_USERS_ADMINS` |
| Regular user | `user1` / `passw0rd` → role `reader` | `ENV_LDAP_USERS_USERS` |

> **Admin bind DN is fixed inside the container image** — it is not configurable via env var and
> must not be exposed as a constant that implies it can be changed at runtime. It is hardcoded as
> a non-overridable value in `ui/lib/config.ts`.
> All other DNs are derived from the base DN `dc=sirius,dc=com` and can be adjusted there if needed.

---

## Sub-Tasks

---

### Sub-Task 1 — ~~Add OpenLDAP Container to the Stack~~ (already done)

**Status:** `[x] done`

OpenLDAP is already registered in `config.ini` as `[openldap]` and included in the `START_ORDER`
and `start_all` parallel-start block in `aidemo.py`. No further infrastructure work needed.

---

### Sub-Task 2 — Install Auth.js v5 and Configure the LDAP Credentials Provider

**Status:** `[ ] pending`

**Intent:**
Add Auth.js v5 to the Next.js project and configure a Credentials provider that:
1. Accepts username + password from the login form
2. Performs an LDAP simple bind as the submitting user (`cn=<username>,ou=users,<baseDN>`)
3. On successful bind, searches the user's group memberships to determine `role`
4. Returns a minimal user object `{ id, name, role }` that Auth.js stores in the JWT session

The LDAP connection details are centralised in `ui/lib/config.ts` as constants with hardcoded
defaults matching the known container values, all overridable by environment variables.

**Expected Outcomes:**
- `ui/package.json` includes `next-auth` (Auth.js v5 beta) and `ldapts`
- `ui/lib/config.ts` exports LDAP constants (`LDAP_URL`, `LDAP_BASE_DN`, `LDAP_ADMIN_DN`,
  `LDAP_ADMIN_PASSWORD`, `LDAP_WRITERS_GROUP_DN`, `LDAP_READERS_GROUP_DN`) with sensible defaults
- `ui/auth.ts` defines the NextAuth config with the Credentials provider and role-mapping logic
- `ui/app/api/auth/[...nextauth]/route.ts` re-exports `{ GET, POST }` from `auth.ts`
- JWT session token contains `{ name, role }` after successful login
- `AUTH_SECRET` is documented in `ui/.env.example`

**Todo List:**
1. Install dependencies in `ui/`:
   ```
   npm install next-auth@beta ldapts
   ```
2. Add to `ui/lib/config.ts` — LDAP section (follow the existing `optional()` pattern):
   ```ts
   // ─── LDAP / Auth ──────────────────────────────────────────────────────────────
   // Admin bind DN is fixed inside the container image — not overridable at runtime.
   export const LDAP_ADMIN_DN        = "cn=admin,dc=sirius,dc=com";
   // All other values can be overridden via environment variables if needed.
   export const LDAP_URL             = optional("LDAP_URL",             "ldap://openldap-demo:1389");
   export const LDAP_BASE_DN         = optional("LDAP_BASE_DN",         "dc=sirius,dc=com");
   export const LDAP_ADMIN_PASSWORD  = optional("LDAP_ADMIN_PASSWORD",  "passw0rd");
   export const LDAP_USERS_OU        = optional("LDAP_USERS_OU",        "ou=users");
   export const LDAP_WRITERS_GROUP   = optional("LDAP_WRITERS_GROUP",   "cn=admins,ou=groups,dc=sirius,dc=com");
   export const LDAP_READERS_GROUP   = optional("LDAP_READERS_GROUP",   "cn=users,ou=groups,dc=sirius,dc=com");
   ```
3. Create `ui/auth.ts`:
   - Import `NextAuth`, `CredentialsProvider` from `next-auth`
   - `authorize(credentials)`:
     a. Bind to LDAP as admin (`LDAP_ADMIN_DN` / `LDAP_ADMIN_PASSWORD`) to search for the user DN
     b. Bind as the found user DN with the submitted password — if bind throws, return `null`
     c. Search `memberOf` attribute (or search both group DNs for `member: <userDN>`) to determine role
     d. Return `{ id: username, name: username, role: 'writer' | 'reader' }`
   - `callbacks.jwt`: copy `user.role` → `token.role`
   - `callbacks.session`: copy `token.role` → `session.user.role`
   - `session: { strategy: 'jwt' }`
4. Extend TypeScript types: add `role: string` to `Session['user']` and `JWT` via module
   augmentation (in `ui/types/next-auth.d.ts` or inline in `auth.ts`)
5. Create `ui/app/api/auth/[...nextauth]/route.ts`:
   ```ts
   export { GET, POST } from "@/auth";
   ```
6. Add `AUTH_SECRET=<generate-with-openssl-rand-base64-32>` to `ui/.env.example`

**Relevant Context:**
- [`ui/lib/config.ts`](../ui/lib/config.ts) — `optional()` helper pattern to follow
- [`ui/app/api/`](../ui/app/api/) — existing API route layout
- Auth.js v5 Credentials provider docs: `authorize` must return `null` on failure (not throw)
- `ldapts` Client API: `bind(dn, password)`, `search(baseDN, { filter, attributes })`, `unbind()`

---

### Sub-Task 3 — Protect All Routes with Middleware

**Status:** `[ ] pending`

**Intent:**
Add a Next.js `middleware.ts` at `ui/` root that intercepts every request. Unauthenticated users
are redirected to `/login`. Authenticated `reader` users get 403 on write-gated API routes.

**Expected Outcomes:**
- Visiting any page while logged out redirects to `/login?callbackUrl=<original>`
- After login, the user lands on the originally requested page
- `POST /api/documents` (ingest) and `DELETE /api/documents/[id]` return `403` for `reader` role
- Public assets (`/_next/*`, `/favicon.ico`) and `/api/auth/*` are exempt

**Write-gated routes** (based on current `ui/app/api/` structure):
- `POST /api/documents` — document ingest
- `DELETE /api/documents/[id]` — document deletion

**Todo List:**
1. Create `ui/middleware.ts` using Auth.js v5 middleware pattern:
   ```ts
   export { auth as middleware } from "@/auth";
   export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|api/auth).*)"] };
   ```
   _or_ use an `authorized` callback inside `auth.ts` for the redirect logic.
2. Inside the middleware / `authorized` callback:
   - No session → redirect to `/login?callbackUrl=<url>`
   - Session exists, request is a write route, `role !== 'writer'` → return 403
   - Otherwise → allow
3. Ensure `/login` itself is excluded from the redirect check (already covered by the matcher
   if `/login` matches the allowed-through pattern, or add it explicitly)
4. Test manually: unauthenticated browser hit on `/` → should land on `/login`

**Relevant Context:**
- [`ui/app/api/`](../ui/app/api/) — enumerate routes to confirm which are write-only
- Auth.js v5 middleware docs: the `authorized` callback receives `{ auth, request }` and returns
  `true` (allow), `false` (redirect to login), or a `Response`/`NextResponse` for custom responses

---

### Sub-Task 4 — Build the Login Page

**Status:** `[ ] pending`

**Intent:**
Create a `/login` page with a username + password form. On failure it shows an inline error. On
success Auth.js redirects to the callback URL.

**Expected Outcomes:**
- `/login` renders a centred form with username, password fields, and a submit button
- Invalid credentials show "Invalid username or password" inline
- Successful login redirects to the app (callback URL or `/`)
- Visual style matches the existing Tailwind + shadcn components

**Todo List:**
1. Create `ui/app/login/page.tsx` as a Server Component
2. Read `searchParams.error` — if `'CredentialsSignin'`, render an error banner
3. Render a `<form>` that POSTs to `/api/auth/signin/credentials` with hidden `csrfToken` and
   `callbackUrl`, **or** use a client `signIn('credentials', { ... })` call — choose based on
   existing page patterns (check whether other pages use server actions or client forms)
4. Style with Tailwind: centred card layout, same font/colour tokens as other pages
5. Confirm `/login` is reachable without a session (middleware matcher must exclude it)

**Relevant Context:**
- [`ui/app/`](../ui/app/) — existing page layout conventions
- Auth.js v5: `signIn('credentials', { username, password, redirectTo: callbackUrl })` from a
  server action is the cleanest pattern for App Router

---

### Sub-Task 5 — Add Username + Logout to the UI Header

**Status:** `[ ] pending`

**Intent:**
Show the logged-in user's name and a logout button in the UI's top-nav header so users always
know who is signed in and can log out.

**Expected Outcomes:**
- Header displays the username (e.g. `user1`) and a logout button/icon
- Clicking logout calls `signOut()` and redirects to `/login`
- The header still renders on all existing pages without visual regressions

**Todo List:**
1. Open `ui/app/layout.tsx` (root layout) — locate the header/nav element
2. Call `auth()` from `@/auth` server-side to get the current session
3. Add a user widget to the header: display `session.user.name` and a logout button
4. Wire the logout button to a server action that calls `signOut({ redirectTo: '/login' })`
   (a `'use server'` inline action or a dedicated `ui/app/actions/auth.ts`)
5. On the `/login` page the header either renders without the user widget (session is null)
   or the login page uses its own minimal layout — confirm and handle

**Relevant Context:**
- [`ui/app/layout.tsx`](../ui/app/layout.tsx) — the root layout is the correct place
- Auth.js v5 Server Component pattern: `const session = await auth()` — no hook needed

---

### Sub-Task 6 — Documentation and `.env.example`

**Status:** `[ ] pending`

**Intent:**
Document the new auth setup so developers running the UI locally (outside containers) know what
env vars to set, and update the README to reflect the complete service list.

**Expected Outcomes:**
- `ui/.env.example` includes `AUTH_SECRET` and all `LDAP_*` override variables with comments
- `README.md` services table includes the OpenLDAP row
- `ui/README.md` has an Auth section explaining roles, env vars, and local dev setup
- `TODO.md` "user login" item is checked off

**Note on `config.ini`:** Because LDAP variables are hardcoded as defaults in `config.ts`, **no
`ENV_LDAP_*` entries are needed in `config.ini`**. The defaults automatically resolve to the
container network addresses. Only `AUTH_SECRET` needs to be injected — add it to `config.ini`
`[ui]` section and document overriding it in `config.local.ini`.

**Todo List:**
1. Create/update `ui/.env.example` — add:
   ```
   # Auth.js
   AUTH_SECRET=<generate: openssl rand -base64 32>

   # LDAP overrides (defaults work inside the container lab network)
   # Admin bind DN is fixed in the container image: cn=admin,dc=sirius,dc=com
   # LDAP_URL=ldap://openldap-demo:1389
   # LDAP_BASE_DN=dc=sirius,dc=com
   # LDAP_ADMIN_PASSWORD=passw0rd
   # LDAP_WRITERS_GROUP=cn=admins,ou=groups,dc=sirius,dc=com
   # LDAP_READERS_GROUP=cn=users,ou=groups,dc=sirius,dc=com
   ```
2. Add `ENV_AUTH_SECRET=changeme` to `config.ini` `[ui]` section; document setting it in
   `config.local.ini` for production-like deployments
3. Update `README.md` services table — add OpenLDAP row (port `1389`, purpose: user directory)
4. Add Auth section to `ui/README.md` describing roles, login flow, and local dev setup
5. Check off the "user login and user session" item in `TODO.md`
