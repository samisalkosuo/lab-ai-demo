# Multi-language UI Plan (`ui/`)

## Top-Level Overview

**Goal:** Make the Next.js UI in `ui/` multi-language. English stays the default. Finnish (`fi`) and Swedish (`sv`) are added now. More languages must be easy to add later.

**Decisions already confirmed with the user**
- One JSON file per language (`ui/messages/en.json`, `fi.json`, `sv.json`). `en.json` is the reference file.
- Library: `next-intl`, used in *without i18n routing* mode. There are no `/fi/...` URLs. The locale comes from a cookie.
- The language selector is in the header next to the username, and also on the login page.
- API-route error messages that reach users are translated too.
- Bob (the assistant) writes the Finnish and Swedish translations.

**Persistence rules**
- The choice is stored in a browser cookie, `NEXT_LOCALE`. It has a long expiry (1 year), `path=/` and `SameSite=Lax`.
- The server only reads the cookie. It stores nothing, so there is no database, session or Auth.js change.
- The cookie is not cleared on logout. `clearAllSessionState()` only touches `aidemo:*` sessionStorage keys, and Auth.js only clears its own cookies. So logging out and back in keeps the language.
- With no cookie, or an unsupported value, the language is English. There is no `Accept-Language` detection.

**Approach**
1. Set up `next-intl` and a locale registry.
2. Build one shared `LanguageSwitcher` component.
3. Move hardcoded strings area by area into `en.json`, `fi.json` and `sv.json` together, so the files never drift apart.
4. Translate the API-route errors.
5. Add a key-parity check script and an "add a language" guide.

**How to add a language later (target outcome)**
1. Copy `ui/messages/en.json` to `ui/messages/<code>.json` and translate the values.
2. Add one entry `{ code, nativeName }` to the locale registry in `ui/i18n/config.ts`.
3. Run `npm run i18n:check`.

No component code changes are needed.

**Out of scope**
- Messages from the Python ingestion backend. They arrive as dynamic text and are shown as received, after a translated prefix.
- RTL layout support.
- Translating document content, LLM answers or metadata values.
- Translating developer-facing log messages.
- Adding a test runner. The parity check is a plain Node script.

## Architecture Notes

- Locale resolution: `ui/i18n/request.ts` (`getRequestConfig`) reads the `NEXT_LOCALE` cookie, validates it against the registry, falls back to `en`, and loads `messages/<locale>.json`.
- `ui/next.config.ts` is wrapped with `createNextIntlPlugin`. It keeps `output: "standalone"`.
- The root layout `ui/app/layout.tsx` sets `<html lang={locale}>` and wraps children in `NextIntlClientProvider`. Server components use `getTranslations`. Client components use `useTranslations`.
- Changing language: a server action `setLocale(code)` validates the code against the registry and sets the cookie. The client then calls `router.refresh()`, which re-renders server components with the new locale.
- `ui/proxy.ts` (Edge, Auth.js) needs no change. Routing does not depend on the locale.
- Pluralisation and interpolation use ICU message syntax. Examples: `{count, plural, one {# document} other {# documents}}` and `{error}`.
- Strings that are not static labels (step names, sort options, detail modes) must be mapped by key (`t(\`rag.steps.${step}\`)`), not by English text.
- Type safety: a `global.d.ts` declares `Messages` as `typeof en.json`, so unknown keys fail type-checking.
- The `Dockerfile` copies the whole source tree and builds. Messages loaded with a dynamic `import()` are bundled by Next, so no Dockerfile change is expected. This is verified in sub-task 8.

```
Browser cookie NEXT_LOCALE
        |
 ui/i18n/request.ts  ->  messages/<locale>.json
        |
 root layout (html lang + NextIntlClientProvider)
        |
 server components (getTranslations)   client components (useTranslations)
        |
 API routes (getTranslations) -> translated error messages
```

---

## Sub-Tasks

### 1. i18n infrastructure and locale registry
**Status:** `[x] done`

**Intent:** Add `next-intl` and the plumbing that resolves the locale from the cookie. Nothing visible changes yet.

**Implementation notes (for later sub-tasks)**
- `next-intl` version installed: `^4.14.9`.
- `ui/i18n/config.ts` exports: `locales` (array of `{ code, nativeName }`, `as const`), `Locale` type, `defaultLocale` (`"en"`), `LOCALE_COOKIE` (`"NEXT_LOCALE"`), `LOCALE_COOKIE_MAX_AGE` (1 year in seconds, for `setLocale` in sub-task 2) and `isLocale(value)`. It has no server-only imports, so client components can import it (the switcher can use `locales`).
- `ui/i18n/request.ts` is the default export `getRequestConfig`. It reads the cookie with `cookies()` from `next/headers`, falls back to `defaultLocale`, and loads `../messages/${locale}.json`. It is picked up automatically by `createNextIntlPlugin()` (default path `./i18n/request.ts`).
- `ui/next.config.ts`: `export default withNextIntl(nextConfig)`; `output: "standalone"` is kept.
- `ui/app/layout.tsx` is now an `async` root layout: `getLocale()` for `<html lang>`, `<NextIntlClientProvider>` with no props (next-intl 4 inherits locale and messages from the request config), and `generateMetadata()` using `getTranslations("metadata")`. The title still uses `NEXT_PUBLIC_APP_TITLE`.
- Messages: `ui/messages/en.json` has one seed namespace, `metadata.description`. `fi.json` and `sv.json` contain the same key, already translated. Sub-tasks 3 and onwards add the other namespaces to all three files.
- **next-intl API difference from the plan:** the type declaration is `ui/global.d.ts` and uses the next-intl 4 `AppConfig` augmentation, not the old global `IntlMessages` interface:
  ```ts
  import type en from "./messages/en.json";
  declare module "next-intl" {
    interface AppConfig { Messages: typeof en; }
  }
  ```
  Message keys are type-checked. Add keys to `en.json` first, or `t("...")` will fail `tsc`. Dynamic keys (for example ``t(`rag.steps.${step}`)``) need the key type to be a union of valid keys, or a cast.
- After a language change, `router.refresh()` is enough (the layout reads the cookie on each request; all pages are dynamic `ƒ`).
- Verification done: `npm install` OK; `npm run build` passes (including TypeScript). Runtime check on the standalone server (`.next/standalone/server.js`, with `AUTH_SECRET` and `AUTH_TRUST_HOST=true`): no cookie → `<html lang="en">`; `NEXT_LOCALE=fi` → `lang="fi"` and the Finnish description; `sv` → `lang="sv"` and the Swedish description; `xx` → `en`. This also shows that the standalone build loads the `messages/*.json` files (useful for sub-task 8).
- `npm run lint` currently reports 6 errors and 10 warnings, all in files that this sub-task did not touch and which existed before (`documents/[type]/page.tsx` and `lib/llm/index.ts` `require()` imports; `DocumentList.tsx` `set-state-in-effect`; unused imports in `FilterBar.tsx`, `AppSidebar.tsx`, `Header.tsx`, `lib/config.ts`, `lib/llm/ollama.ts` and `watsonx.ts`). No new lint problems come from the i18n files. Sub-tasks that touch those files (3, 4) can fix the unused imports as they go, but should not be blocked by the pre-existing errors.
- Windows note: `Invoke-WebRequest -Headers @{Cookie=...}` did not pass the cookie reliably; use a `WebRequestSession` with a cookie for manual tests.

**Expected Outcomes**
- The app builds and runs exactly as before, in English.
- `ui/messages/en.json` exists with a few seed keys.
- Locale resolution works. A `NEXT_LOCALE=fi` cookie changes `<html lang>`.

**Todo List**
- Add `next-intl` to `ui/package.json`.
- Create `ui/i18n/config.ts`: the supported-locale registry (`en` English, `fi` Suomi, `sv` Svenska), the `defaultLocale`, the cookie name and an `isLocale()` guard.
- Create `ui/i18n/request.ts` with `getRequestConfig`: read the cookie, validate it, load the messages.
- Wrap `ui/next.config.ts` with `createNextIntlPlugin`.
- Update `ui/app/layout.tsx`: dynamic `<html lang>`, `NextIntlClientProvider`, and `generateMetadata` for the translated description. The title still comes from `NEXT_PUBLIC_APP_TITLE`.
- Create `ui/messages/en.json` (seed) and the `Messages` type declaration.
- Create empty-but-valid `fi.json` and `sv.json` so the registry entries resolve.

**Relevant Context**
- `ui/app/layout.tsx`, `ui/next.config.ts`, `ui/package.json`, `ui/proxy.ts` (unchanged).
- Existing `ui/lib/` helpers for style conventions.

---

### 2. Language switcher (header and login page)
**Status:** `[x] done`

**Intent:** Let users change the language and have the choice persist in the browser.

**Implementation notes (for later sub-tasks)**
- Server action: `ui/app/actions/locale.ts`, `setLocale(code: string): Promise<void>`. It ignores codes that fail `isLocale()`, otherwise sets `NEXT_LOCALE` with `path=/`, `maxAge=LOCALE_COOKIE_MAX_AGE` (1 year) and `sameSite: "lax"`. It is a separate file from `auth.ts`, so `logout()` is untouched and does not touch the cookie. The cookie is not set `httpOnly` (the Next.js default); it holds no secret, and only the server reads it.
- Component: `ui/components/layout/LanguageSwitcher.tsx`, named export `LanguageSwitcher` (client component, no props). It uses the `Select` primitive from `ui/components/ui/select.tsx` (built on `@base-ui/react` 1.8, no other component used it before) and `Tooltip`. The options come from `locales` in `ui/i18n/config.ts` and show `nativeName`, so a new registry entry appears in the switcher automatically. Current value comes from `useLocale()`. On change it calls `await setLocale(code)` and then `router.refresh()`.
- `Select` is given `items={{ en: "English", fi: "Suomi", ... }}` so the trigger shows the native name. `SelectContent` uses `alignItemWithTrigger={false}` and `align="end"` so the list opens below the trigger instead of over it.
- Placement: `Header.tsx` renders `<LanguageSwitcher />` between `<HealthBadge />` and the username block. `ui/app/login/page.tsx` renders it in `<div className="absolute top-4 right-4">`. The login page is outside `TooltipProvider` (that provider is only in `app/(main)/layout.tsx`); the build and page render work without it, because Base UI's provider is optional (it only shares the open delay). Whether the tooltip appears on hover on the login page was not checked in a browser.
- Translated keys, namespace `languageSwitcher`, in all three message files: `ariaLabel` ("Language" / "Kieli" / "Språk") and `tooltip` ("Change language" / "Vaihda kieltä" / "Byt språk"). Language names are not keys; they come from the registry.
- How to add a translated key for the switcher or any other component: add the key to `ui/messages/en.json` first (the `Messages` type comes from it), then the same key to `fi.json` and `sv.json`, then use `useTranslations("languageSwitcher")` (client) or `await getTranslations("languageSwitcher")` (server).
- Sub-task 3 will move the login page and header strings into `login.*` and `header.*`. `LanguageSwitcher` needs no change for that. `Header.tsx` still has the unused `Badge` import (pre-existing warning); sub-task 3 can remove it.
- Verification done: `npm run lint` reports the same 6 errors and 10 warnings as before, none in files touched here. `npm run build` passes (including TypeScript). Runtime check on the standalone server: `/login` with no cookie → `lang="en"`, aria-label "Language"; `fi` → `lang="fi"`, "Kieli"; `sv` → `lang="sv"`, "Språk"; `xx` → `en`. Calling the `setLocale` server action with `["fi"]` returned `Set-Cookie: NEXT_LOCALE=fi; Path=/; Expires=…; Max-Age=31536000; SameSite=lax`; with `["xx"]` no `NEXT_LOCALE` cookie was set.
- Not verified in a browser: the click interaction (opening the dropdown, choosing a language, and the `router.refresh()` re-render), and the cookie surviving logout. Logout survival follows from the code: `logout()` only calls `signOut`, and `clearAllSessionState()` only clears `aidemo:*` sessionStorage keys. The full manual flow is in sub-task 8.
- Testing note for the standalone server: server action IDs change on each build. To call `setLocale` by hand, read the ID from `.next/server/server-reference-manifest.json`, then POST to `/login` with the header `Next-Action: <id>` and body `["fi"]`. Copy `.next/static` into `.next/standalone/.next/static` for the page to load assets.

**Expected Outcomes**
- A language selector sits next to the username in the header, and on the login page.
- Choosing a language updates the UI immediately and sets the cookie.
- The choice survives reloads, logout, and login in the same browser.
- No server-side storage is added.

**Todo List**
- Create the server action `setLocale` in `ui/app/actions/` (next to `auth.ts`). It validates the code and sets the cookie.
- Create a client component `ui/components/layout/LanguageSwitcher.tsx` that lists the registry languages by their native names. It uses the existing UI primitives and `lucide-react` (for example a `Languages` or `Globe` icon). It calls `setLocale` and then `router.refresh()`.
- Place it in `Header.tsx` between `HealthBadge` and the username block.
- Place it on `ui/app/login/page.tsx`, for example in the top-right corner of the page.
- Add the selector's own aria-label and tooltip as translated keys. Language names are not translated and always show in their own language.

**Relevant Context**
- `ui/components/layout/Header.tsx` (the username block is at about line 88), `ui/app/login/page.tsx`, `ui/app/actions/auth.ts`.
- `ui/components/ui/` for the existing select, dropdown and tooltip primitives. Check what is available before choosing one.

---

### 3. Translate shell: login page, header, sidebar
**Status:** `[x] done`

**Intent:** Translate the chrome that appears on every page. This is also the pattern for the later sub-tasks.

**Implementation notes (for later sub-tasks)**
- Namespaces added to `en.json`, `fi.json` and `sv.json` (same keys in all three):
  - `login`: `title`, `description`, `invalidCredentials`, `username`, `password`, `submit`.
  - `header`: `connecting`, `healthDb`, `healthEmbeddings`, `healthLlm` (each takes `{value}`), `cannotReachApi`, `signOut`.
  - `sidebar`: `overview`, `documents`, `chat`, `tools`, `uploadDocument`, `translate`, `speechToText`, `system`, `soon`, `comingSoon`, `version`.
  - `common`: `connected`, `disconnected`, and `documentTypes.<slug>` for the five document types (`building-inspection`, `doctor-visit`, `project-update`, `social-services-visit`, `traffic-incident`). Sub-tasks 4, 5 and 6 should reuse `common.connected`/`disconnected` (System page) and `common.documentTypes.*` (document pages, chat scope labels) instead of adding duplicates.
- `ui/app/login/page.tsx` (server): `const t = await getTranslations("login")`, imported from `next-intl/server`. `handleSignIn` (a server action) has no user-facing text, so it is unchanged.
- `Header.tsx` and `AppSidebar.tsx` (client): `useTranslations("header" | "sidebar" | "common")`. In `Header.tsx`, `HealthBadge` and `Header` each call `useTranslations` themselves (each is its own component). `NavItem` in `AppSidebar.tsx` calls `useTranslations("sidebar")` for the "Soon" badge and tooltip.
- The health tooltip lines use ICU interpolation (`"DB: {value}"`), so the label can be reworded or reordered per language while the provider value stays raw. Provider/DB values from the API are not translated. "LLM" stays in all languages.
- Document-type labels in the sidebar are looked up by slug: ``tc(`documentTypes.${dt.slug}` as Parameters<typeof tc>[0])``. The cast is needed because `DOCUMENT_TYPES` slugs are typed as a union that also includes `"general"`, which has no key; the sidebar list never contains `"general"`. **`DOCUMENT_TYPES[].label`, `filterFields[].label`, `summaryFields[].label`, `suggestedQuestions` and `singleDocumentQuestions` in `ui/lib/documents/types.ts` are still English.** Sub-tasks 4 and 5 must translate those by key (they are not part of this sub-task). `types.ts` itself was not changed.
- `ClearSessionState.tsx` renders `null` and has no strings; no change.
- `AppSidebar.tsx` version text: `sidebar.version` is the whole string "AI Demo v0.1" in each language (not parameterised; the product name and version number are the same everywhere). Change all three files together if the version changes.
- Cleanup: removed the unused `Badge` import in `Header.tsx` and the unused `useEffect` import in `AppSidebar.tsx` (both were pre-existing lint warnings).
- Finnish/Swedish wording choices (keep consistent in later sub-tasks): sign in = "Kirjaudu sisään" / "Logga in"; sign out = "Kirjaudu ulos" / "Logga ut"; chat = "Keskustelu" / "Chatt"; documents = "Dokumentit" / "Dokument"; system = "Järjestelmä" / "System"; connected = "Yhdistetty" / "Ansluten"; disconnected = "Ei yhteyttä" / "Frånkopplad"; embeddings = "Upotukset" / "Inbäddningar".
- Layout check: this was done by reading the code, not in a browser. The sidebar is a fixed `w-64`; the longest label, "Liikenneonnettomuudet" (21 characters), fits at `text-sm`. The Finnish/Swedish "Soon" badges ("Pian" / "Snart") are as short as English. The group headings are `uppercase` with `tracking-wider` ("Työkalut", "Dokumentit" fit). The header text is `text-xs` with `gap-3`; "Yhdistetty" and "Frånkopplad" are about the same length as the English words. The longer health tooltip text ("Ingestion API:in ei saada yhteyttä") is inside a tooltip, which wraps. Worth a quick visual check in sub-task 8.
- Verification done: `npm run build` passes (including TypeScript, with message keys type-checked against `en.json`). `npm run lint` reports the same 6 pre-existing errors as before and 8 warnings (down from 10, because of the two removed unused imports); no new problems. Not verified in a browser: that the texts visibly change after using the switcher (follows from the code path verified in sub-task 2: cookie → `router.refresh()` → server and client components re-render).

**Expected Outcomes**
- Login, header (health badge, tooltips, sign out) and sidebar (nav labels, "Soon" badges, version text) are fully translated in en, fi and sv.
- The switcher visibly changes these texts.

**Todo List**
- Add keys to `en.json`, grouped by area (`login.*`, `header.*`, `sidebar.*`, `common.*`).
- Replace the hardcoded strings in `ui/app/login/page.tsx` (server component, `getTranslations`), `Header.tsx` and `AppSidebar.tsx` (client components, `useTranslations`).
- Write the Finnish and Swedish translations.
- Check that the longer Finnish and Swedish words do not break the header or sidebar layout.

**Relevant Context**
- `ui/components/layout/Header.tsx`, `AppSidebar.tsx`, `ClearSessionState.tsx`, `ui/app/login/page.tsx`.

---

### 4. Translate documents area and statistics
**Status:** `[x] done`

**Intent:** Translate document browsing and the stats pages. Make dates and numbers follow the selected language.

**Implementation notes (for later sub-tasks)**
- Namespaces added to `en.json`, `fi.json` and `sv.json` (same keys in all three, checked with a throwaway script: no missing/extra keys, same `{placeholders}`):
  - `documents`: UI strings (`searchPlaceholder`, `sortNewest`/`sortOldest`/`sortTitleAsc`, `clearFilters`, `documentCount`, `docCountShort`, `page`, `previous`, `next`, `noMatch`, `noIngested`, `failedToLoad`, `chunks`, `ingested`, tab names, metadata section headings, error page, breadcrumb, `download`, `thisDocument`, …) plus four keyed groups: `metadataKeys.<field>`, `filterFieldLabels.<slug>.<field>`, `summaryFieldLabels.<slug>.<field>` and `suggestedQuestions.<slug>` / `suggestedQuestions.<slug>-single` (arrays of strings).
  - `stats`: page and chart strings (`overviewTitle`, `totalDocuments`, `totalChunks`, `documentTypes`, `lastIngested`, `docsByCategory`, `categoryDistribution`, `docsOverTime`, `typeStatsTitle`, `typeStatsDescription`, `byField`, `distributionByField`, `unknown`, `chartValueLabel`, `chartCountLabel`).
  - `common`: added `yes` / `no` (used for boolean metadata values). Document-type names reuse `common.documentTypes.<slug>` from sub-task 3.
- **`ui/lib/documents/types.ts` no longer contains any user-visible text.** `DocumentTypeConfig.label`, `filterFields[].label`, `summaryFields[].label`, `suggestedQuestions` and `singleDocumentQuestions` were removed. Everything is looked up by key (slug + field key). A comment on the interface lists the key paths. The type label comes from `common.documentTypes.<slug>`. Because the keys are typed against `en.json`, dynamic keys use the same cast as the sidebar: ``t(`filterFieldLabels.${slug}.${key}` as Parameters<typeof t>[0])``. When you add a document type or a field, add the key to all three message files.
- **Sub-task 5 impact:** `RagChat.tsx` used `getDocumentTypeConfig(...).suggestedQuestions`. It now calls `useTranslations("documents")` and reads the arrays with `tDocs.has(key)` / `tDocs.raw(key)` (`suggestedQuestions.<slug>-single` first for a single document, then `suggestedQuestions.<slug>`). This was the only change made in the chat code; everything else in `RagChat.tsx` (settings labels, aria-labels, "Send"/"Stop", etc.) is still English and belongs to sub-task 5. `RagChat.tsx` also now has `import { useTranslations } from "next-intl"`.
- Scope label (the chat badge, e.g. "Rakennustarkastukset · Kunta: Ranua") is built in `DocumentsWithChat` from `common.documentTypes.<slug>`, `documents.scopeFilterPart` (`"{label}: {value}"`) and `documents.scopeText` (`"text: {text}"`), so it follows the active language. It is stored in chat messages (`scopeLabel` per answer), so old stored answers keep the language they were created in. Sub-task 5 should not try to re-translate those.
- `MetadataTable` looks labels up in `documents.metadataKeys.<field>` with `t.has()` and falls back to the old "snake_case → Title Case" for unknown keys. Booleans use `common.yes` / `common.no`. Metadata values themselves are not translated.
- Dates and numbers: `DocumentCard` (now a client component, because it needs hooks) uses `useFormatter().dateTime(date, { year: "numeric", month: "short", day: "numeric" })`. Both stats pages use `format.number()` for counts and `format.dateTime(…, { year, month, day: "numeric" })` for "Last ingested". `PieChartCard` percent labels use `format.number(percent, { style: "percent", maximumFractionDigits: 0 })` (Finnish and Swedish write "45 %", with a space). No `toLocaleDateString` / `toLocaleString` / `toFixed` remain in these folders. Invalid dates fall back to the raw string (as before).
- Plurals (ICU): `documents.documentCount`, `documents.docCountShort` (chat panel header) and `documents.chunks` (badge in `DocumentCard` and `DocumentDetail`). Finnish uses the partitive after a number ("5 dokumenttia", "0 palasta"). Swedish has the same form for one and other for "dokument" and "fragment". Checked with `createTranslator` for counts 0, 1 and 5.
- Prefix + raw error: `documents.failedToLoad` / `failedToLoadContent` / `failedToLoadChunks` take `{error}` and show the raw `String(e)` text (for example "Error: HTTP 500") after the translated prefix. Sub-task 7 does not need to change these.
- Chart defaults: `AreaChartCard` and `BarChartCard` no longer have `"Documents"` / `"Count"` as default props. They call `useTranslations("stats")` and fall back to `stats.chartValueLabel` / `stats.chartCountLabel` when `valueLabel` is not passed.
- `countByField(docs, fieldKey, unknownLabel = "Unknown")` in `ui/lib/documents/stats.ts` got a third parameter for the translated "Unknown" bucket name. The type stats page passes `t("unknown")`. The default is only a safe fallback.
- Server vs client: `documents/[type]/[id]/page.tsx` (server) uses `getTranslations("documents")` and `getTranslations("common")`. `documents/[type]/error.tsx` is a client component with `useTranslations`. `documents/[type]/page.tsx` and `loading.tsx` have no text. Pages `stats/page.tsx` and `documents/[type]/stats/page.tsx` are client components and use hooks.
- Lowercase in sentences: `documents.browseDescription` and `stats.typeStatsDescription` insert the type name in lowercase using `toLocaleLowerCase(locale)` (`useLocale()`), as the English text did. The Finnish/Swedish sentences were written so a lowercase plural name fits ("Selaa, suodata ja tutki dokumentteja: rakennustarkastukset.").
- Wording choices (keep consistent): chunk = "palanen" / "fragment" (plural "palaset" in the tab); document = "dokumentti" / "dokument"; metadata = "Metatiedot" / "Metadata"; ingested = "Ladattu" / "Inläst" (not "uppladdad", because it describes the backend ingestion); statistics = "Tilastot" / "Statistik"; severity = "Vakavuus" / "Allvarlighet"; municipality = "Kunta" / "Kommun"; incident = "Tapahtuma" / "Olycka" (matches the existing type names "Liikenneonnettomuudet" / "Trafikolyckor"); Finnish `breadcrumbHome` = "Etusivu" (Swedish "Hem"); "Download" = "Lataa" / "Ladda ned". Finnish suggested questions use imperative "Tee yhteenveto …".
- Layout check was done by reading the code, not in a browser. Possible tight spots: the filter inputs are `w-36` (144 px) with placeholders like "Päärakennusaine" (15 chars) and "Tapahtuman tyyppi" (17 chars), which may be cut off at the right edge of the placeholder; they still work because they are only placeholders. The sort `<select>` has auto width. "Raportointipäivä" etc. in card labels wrap inside `flex-wrap`. Worth a quick visual check in sub-task 8.
- Not translated on purpose: document `category` badge in `DocumentDetail` (raw stored value, like the other metadata values); filenames; titles and summaries; chart data names from the backend (only the `Unknown` bucket and the category labels in the overview chart are translated); `loading.tsx` skeletons (no text).
- `[type]/page.tsx` still uses `require()` in `generateStaticParams`, and `DocumentList.tsx` still has its two `set-state-in-effect` errors; both are pre-existing and were not changed.
- Verification done: `npx tsc --noEmit` clean; `npm run build` passes (including TypeScript, with all message keys type-checked against `en.json`); `npm run lint` reports the same 6 errors as before (`[type]/page.tsx` 1, `DocumentList.tsx` 2, `lib/llm/index.ts` 3) and 7 warnings (down from 8: `FilterBar.tsx` unused `useState` import was removed because the file now needs `useTranslations` instead). No new lint problems. Message-file parity and ICU plural output checked with a throwaway Node script (removed afterwards). Not verified in a browser: the visible text change after using the switcher on these pages.

**Expected Outcomes**
- The document list, filters, detail view and stats pages are translated.
- Counts use plural rules.
- Dates and numbers are formatted for the selected locale.

**Todo List**
- Translate `DocumentList`, `FilterBar`, `DocumentDetail`, `DocumentsWithChat`, `DocumentCard`, `MetadataTable` and `ChunkViewer`, and the document pages under `ui/app/(main)/documents/`.
- Translate `ui/app/(main)/stats/page.tsx` and `ui/app/(main)/documents/[type]/stats/page.tsx`. The grep found "Total Documents", "Total Chunks" and similar labels there.
- Use ICU plurals for "N document(s)".
- Replace `toLocaleDateString(undefined, …)` and `toLocaleString()` with the active locale. Use `useLocale()`, or `useFormatter()` from `next-intl`.
- Translate the chart default label ("Documents") in `ui/components/charts/`, passed in as a prop.
- Translate "Failed to load …: {error}" with a translated prefix and the raw error text.
- Run a final grep for remaining English literals in these folders.

**Relevant Context**
- `ui/components/documents/*`, `ui/components/charts/*`, `ui/app/(main)/documents/**`, `ui/app/(main)/stats/page.tsx`.

---

### 5. Translate chat and RAG chat
**Status:** `[x] done`

**Intent:** Translate the chat features. They have the most strings and the most dynamic text.

**Implementation notes (for later sub-tasks)**
- Namespaces added to `en.json`, `fi.json` and `sv.json` (exact key parity and placeholder parity across all three):
  - `chat`: general chat strings (`title`, `defaultModelDescription`, `emptyState`, `inputPlaceholder`, `send`, `requestFailed`).
  - `rag`: RAG chat strings (`chatSettings`, `groundedDescription`, `topKTooltip`, `analyzeScope`, `analyzeScopeTooltip`, `modes.<mode>`, `analyzeHelp.<mode>`, `maxDocuments`, `detail`, `details.<detail>`, `fullTextUpTo`, `fullTextLimitTooltip`, `fullTextLimit`, `docsSuffix`, `clearConversation`, `emptySingleDoc`, `emptyMultiDocs`, `inputPlaceholderSingle`, `inputPlaceholderMulti`, `stop`, `send`, `infoAnalyzeSample`, `infoAnalyze`, `infoAutoFallback`, `infoStandard`, `analysisAll`, `analysisSample`, `analysisUnknown`, `analysisDetailFull`, `analysisDetailSummary`, `analysisTokens`, `noMatchesScope`, `noMatches`, `stopped`, `searchingScopeTooltip`, `starting`, `steps.<step>`, `stepFound`, `stepReadingInfo`, `sourcesCount`, `cosineDistanceTooltip`, `percentRelevant`, `showLess`, `showMore`, `distance`, `retrievedContextCount`, `showMoreContext`, `responseEndedUnexpectedly`, `requestFailed`).
- `ChatPage.tsx` uses `useTranslations("chat")` for page title, placeholder, empty state, send button, and fallback error message.
- `RagChat.tsx` uses `useTranslations("rag")` for settings panel, mode selectors, help text, detail mode dropdown, input placeholders, stop/send buttons, coverage banner, and empty state.
- `Indicators.tsx` uses `useTranslations("rag")` for `ScopeBadge` tooltip and `StepIndicator` pipeline step labels (`t("steps.<step>")`), spinner state ("Starting…"), and interpolated details (`stepFound` with ICU plurals, `stepReadingInfo` with detail mode).
- `SourcesPanel.tsx` uses `useTranslations("rag")` for source count chips, cosine distance tooltip, relevance percentage, show more/less toggles, and context pagination.
- `RagMarkdown.tsx` is a pure markdown/citation badge renderer with no user-facing literal labels; no translation needed.
- `useRagChat.ts` uses `useTranslations("rag")` for error messages ("The response ended unexpectedly." and "Request failed ({status})"). `t` is included in `send`'s `useCallback` dependency array.
- Persisted message state in `sessionStorage` remains locale-independent: pipeline step names (`rewriting`, `searching`, `reading`, `generating`) and detail modes (`summary`, `full`, `auto`) are stored as codes/keys, so existing and restored messages render in the active locale dynamically.
- Technical terms kept consistent: Top-K, LLM, RAG.
- Finnish and Swedish translations follow conventions established in earlier sub-tasks:
  - Chat = "Keskustelu" / "Chatt"
  - Analyze scope = "Analysoi laajuus" / "Analysera omfång"
  - Sources = "Lähteet" / "Källor"
  - Retrieved context = "Haettu konteksti" / "Hämtad kontext"
- Verification done: `npm run lint` has no new errors or warnings (only the 6 pre-existing errors in untouched files); `npm run build` succeeds; key and ICU parameter parity verified across `en.json`, `fi.json`, and `sv.json`.

**Expected Outcomes**
- `ChatPage`, `RagChat`, step indicators, the sources panel and the chat settings are translated, including help text and the Off/On/Auto and Summary/Full text option labels.
- The messages produced inside `useRagChat` are translated.

**Todo List**
- Translate `ChatPage.tsx`, `RagChat.tsx`, `rag/Indicators.tsx`, `rag/SourcesPanel.tsx`, `rag/RagMarkdown.tsx` (if it has labels) and `DocumentDetail`'s chat tab.
- In `Indicators.tsx`, translate the step labels and the interpolated text ("N found", "full text", "summaries") by key and ICU parameters.
- In `useRagChat.ts`, translate "The response ended unexpectedly." and any other literals via `useTranslations`.
- Keep stored message state locale-independent. Stored messages from sessionStorage must keep working. Do not store translated strings in the persisted state where a key could be stored instead.
- Write the Finnish and Swedish translations. Keep technical terms (Top-K, LLM, RAG) consistent.

**Relevant Context**
- `ui/components/chat/*`, `ui/components/chat/rag/*`, `ui/lib/usePersistentState.ts`.

---

### 6. Translate System page
**Status:** `[x] done`

**Intent:** Translate the system configuration page.

**Implementation notes (for later sub-tasks)**
- New namespace `system` in `en.json`, `fi.json` and `sv.json` (same 13 keys in all three): `description`, `backendTitle`, `failedToLoad`, `ingestionApiUrl`, `health`, `database`, `embeddingProvider`, `llmProviderIngestion`, `provider`, `model`, `baseUrl`, `chatLlm`, `documentsLlm`.
- Reused existing keys instead of adding duplicates: `common.connected` / `common.disconnected` (backend status badge), `sidebar.system` (page `<h1>`, so the heading and the nav label always match) and `header.cannotReachApi` (the "Cannot reach Ingestion API" value shown when `/api/health` fails). `Provider`, `Model` and `Health` had no earlier `common.*` key, so they are new `system.*` keys (the plan's "Provider, Model and similar" did not exist yet in `common`).
- `ui/components/system/SystemPage.tsx` (client component, already `"use client"`): `useTranslations("system" | "common" | "sidebar" | "header")` in `SystemPage`; `LLMCard` calls `useTranslations("system")` itself (it is a separate component). No logic, markup or classNames changed.
- `ui/app/(main)/system/page.tsx` has no text (it only renders `<SystemPage />`), so it was not changed.
- Untranslated on purpose: values from the API (`ingestionApiUrl`, `db`, `embedding_provider`, `llm_provider`, feature `provider` / `model` / `url`) and the "—" placeholder. "LLM", "Ingestion API", "URL" and "Backend" stay as technical terms, consistent with the header ("LLM", "Ingestion API:in …").
- Finnish/Swedish wording (keep consistent): backend = "Taustajärjestelmä" / "Backend"; health = "Tila" / "Status"; database = "Tietokanta" / "Databas"; provider = "Tarjoaja" / "Leverantör"; model = "Malli" / "Modell"; embedding provider = "Upotusten tarjoaja" / "Leverantör av inbäddningar" (consistent with embeddings = "Upotukset" / "Inbäddningar"); ingestion = "lataus" / "inläsning" (consistent with ingested = "Ladattu" / "Inläst"); Base URL = "Perus-URL" / "Bas-URL"; chat/documents LLM = "Keskustelun LLM" / "LLM för chatt" and "Dokumenttien LLM" / "LLM för dokument". "Ingestion API URL" is "Ingestion API:n URL" / "URL till Ingestion API".
- Layout check was done by reading the code, not in a browser. `InfoRow` has a `shrink-0` label and a `break-all` value in a `max-w-3xl` card, so the longest label ("Leverantör av inbäddningar", 26 characters) fits next to typical values; very long URLs wrap in the value column. Worth a quick visual check in sub-task 8.
- Verification done: `npm run lint` reports the same 6 pre-existing errors and 7 warnings as before (none in the system files); `npm run build` passes (including TypeScript, with keys type-checked against `en.json`). A stale `.next` folder caused an `EPERM unlink` on the first build (Windows/OneDrive file lock); deleting `ui/.next` and rebuilding fixed it. Key parity was checked by structure (the same 13 keys added in the same order in all three files); the `npm run i18n:check` script does not exist yet (sub-task 8). Not verified in a browser.

**Expected Outcomes**
- `SystemPage` and its route page are fully translated. Technical values (provider names, URLs, models) are untouched.

**Todo List**
- Translate `ui/components/system/SystemPage.tsx` and `ui/app/(main)/system/page.tsx`.
- Reuse `common.*` keys (Connected, Disconnected, Provider, Model and similar) from earlier sub-tasks to avoid duplicates.
- Write the Finnish and Swedish translations.

**Relevant Context**
- `ui/components/system/SystemPage.tsx`, `ui/app/(main)/system/page.tsx`.

---

### 7. Translate API-route error messages
**Status:** `[x] done`

**Intent:** Messages returned by `ui/app/api/*` and shown to users appear in the selected language.

**Expected Outcomes**
- Error responses and streamed `error` events from the API routes use the cookie locale.
- Errors that include text from the backend or exceptions show a translated prefix followed by the raw detail.
- No existing response shape or status code changes.

**Implementation notes (for later sub-tasks)**
- `getTranslations("errors")` is called at the top of each route handler, before any other work. The cookie locale is resolved automatically by next-intl via `request.ts`. No cookie-reading code was duplicated.
- `chat/rag/route.ts`: `getTranslations("errors")` is awaited in the `POST` handler, then the resulting `t` is passed explicitly to both `validateRequest(body, t)` and `makeNdjsonStream(t, handler)`. This avoids relying on the request context inside the stream (which may no longer be active).  `type ErrorsT = Awaited<ReturnType<typeof getTranslations<"errors">>>` is defined locally so both functions are typed without circular coupling.
- `validateRequest` and `makeNdjsonStream` now accept `t` as their first argument; the generic catch in `makeNdjsonStream` uses `t("unexpected", { error: String(err) })`.
- `chat/rag/route.ts` stream errors: `searchFailed` (`{error}` ICU parameter), `llmFailed` (`{error}`), `unexpected` (`{error}`) for the outer catch.
- `chat/route.ts`, `documents/route.ts`, `documents/[id]/route.ts`, `documents/[id]/chunks/route.ts`: use `t("unexpected", { error: String(error) })` for caught exceptions; `[id]/route.ts` also uses `t("documentNotFound")` for the 404 case.
- `documents/[id]/file/route.ts`: uses `t("upstreamUnreachable", { error: String(err) })` for the fetch failure and `t("upstreamStatus", { status: upstreamRes.status })` for non-OK upstream responses. Response shape and status codes are unchanged.
- `health/route.ts`: uses `t("upstreamUnreachable", { error: String(error) })` (the health endpoint is purely an upstream proxy).
- `llm/test/route.ts`: uses `t("llmTestFailed", { error: String(error) })`.
- `system/route.ts` has no user-visible error strings (it only reads config and always returns 200); no change.
- `auth/[...nextauth]/route.ts` is a next-auth handler; no user-visible text to translate.
- New `errors.*` namespace: 22 keys in `en.json`, `fi.json` and `sv.json`. All three files have identical keys and ICU placeholders. Dynamic fields (`{error}`, `{field}`, `{status}`) are consistent across all three.
- Client components (`DocumentList`, `DocumentDetail`, `ChatPage`, `useRagChat`): they all use `data.error` (or `evt.message` in the stream) as a string, which is exactly what the API now returns — a translated string. No client changes are needed. `useRagChat` line 313 does `msg = String(data.error)`, which keeps working. `ChatPage` line 89 does `data?.error ?? t("requestFailed", …)`, which keeps working. `DocumentList` and `DocumentDetail` create `new Error(\`HTTP ${r.status}\`)` on non-OK responses before ever reading the JSON body, so the translated server error is not involved in those fetch paths — which is fine, because those components already show translated "Failed to load" prefixes wrapping the `Error` message.
- Verification: `npm run lint` — same 6 pre-existing errors, 7 pre-existing warnings, no new problems. `npm run build` — clean TypeScript, all routes `ƒ`. Not verified at runtime: no request was sent to the routes with a `NEXT_LOCALE` cookie, so the translated error text in fi/sv was not seen in a real response. Key and placeholder parity of the `errors` namespace was checked by reading the three files, not by a script (`npm run i18n:check` arrives in sub-task 8). Behaviour note: caught exceptions now read "Unexpected error: {error}" (in English) instead of the bare `String(error)`.

**Todo List**
- In the route handlers, use `getTranslations` (server-side, with an `errors.*` namespace). The cookie is readable in route handlers through the same `request.ts`.
- `ui/app/api/chat/rag/route.ts`: resolve the translator before the stream starts and reuse it inside the NDJSON stream. This covers the validation messages (`validateRequest`), "Invalid JSON body.", "Search failed: {error}", "LLM generation failed: {error}" and the generic `String(err)` event.
- `ui/app/api/chat/route.ts`, `documents/route.ts`, `documents/[id]/route.ts`, `documents/[id]/file/route.ts` ("Upstream returned {status}"), `documents/[id]/chunks/route.ts`, `health/route.ts` and `llm/test/route.ts`: translate the user-facing error strings.
- Parameter names in validation messages (`messages`, `scope`, `top_k`) stay literal inside the translated sentence.
- Add the keys to `en.json`, `fi.json` and `sv.json`.
- Check that the client displays server messages as received: `DocumentList`, `DocumentDetail`, `ChatPage` and `useRagChat`.

**Relevant Context**
- `ui/app/api/**/route.ts`. `chat/rag/route.ts` has the `validateRequest` function (about lines 90–170) and the stream error emitters (about lines 80, 300, 400).

---

### 8. Parity check, "add a language" guide and verification
**Status:** `[x] done`

**Intent:** Keep the language files consistent and document how to add a language.

**Implementation notes**
- `ui/scripts/check-i18n.mjs` (plain Node ESM, no dependencies). It parses the `locales` array in `ui/i18n/config.ts` (regex on `code: "…"`), lists `ui/messages/*.json`, and fails if a registered language has no file or a file has no registry entry. It then flattens each file (nested objects and arrays, keys like `documents.suggestedQuestions.traffic-incident.0`) and compares it with `en.json` for: missing keys, extra keys, empty values, and mismatched ICU placeholders. The placeholder check is a small ICU scanner: it collects argument names with their type (`count:plural`, `state:select`, `error`), including arguments nested inside plural/select branches, and handles `'{'` quoting. Exit code 1 and a list of problems on failure. Parse errors in a JSON file are reported as problems.
- `ui/package.json`: `"i18n:check": "node scripts/check-i18n.mjs"`.
- `ui/messages/README.md`: the 3 steps to add a language, what the check enforces, key naming conventions, ICU examples (interpolation, plural, `=0`, select), why language names are native and not translated, and how to use messages in code.
- Real findings: no parity problems existed in the message files (`npm run i18n:check` passed on the first run). One hardcoded user-visible string was found by the grep and fixed: the `aria-label="breadcrumb"` on the breadcrumb `<nav>` in `documents/[type]/[id]/page.tsx`. The key `documents.breadcrumbLabel` was added to all three files (Breadcrumb / Leipäpolku / Sökväg) and passed through `<Breadcrumb aria-label={…}>`. Now 329 keys per language.
- Left as is on purpose: `aria-label="Top-K"` in `RagChat.tsx` (technical term, same in all languages); the `sr-only` "More" in `BreadcrumbEllipsis` in `components/ui/breadcrumb.tsx` (shadcn primitive, not used anywhere); `new Error(...)` messages in `ui/lib/**` (developer-facing; the API routes wrap them with a translated prefix); `{ error: "Forbidden" }` in `ui/auth.config.ts` (Edge middleware, 403 for non-writers; not translated in sub-task 7 and still English — see the follow-up list below).
- Negative tests of the checker (each on a temporary change, then restored; `fi.json` is byte-identical to the backup): removed key `header.signOut` → `missing key "header.signOut"`, exit 1; renamed `{count, plural…}` to `{n, plural…}` → `placeholders differ … (expected {count:plural}, found {n:plural})`, exit 1; empty `login.submit` → `empty value`, exit 1; extra key `login.bogus` → `extra key`, exit 1; renamed `sv.json` → `Language "sv" is in i18n/config.ts but messages/sv.json does not exist`, exit 1; added `de.json` without a registry entry → `messages/de.json exists but "de" is not in the locales registry`, exit 1. After restoring: OK, exit 0.
- Lint: the same 6 pre-existing errors and 7 warnings as before sub-task 8 (`DocumentList.tsx` 2, `[type]/page.tsx` 1, `lib/llm/index.ts` 3). Build: passes (including TypeScript), all routes `ƒ`.
- Standalone build: `.next/standalone` has no `messages/` folder, and none is needed. The `import(\`../messages/${locale}.json\`)` in `i18n/request.ts` is bundled by Next into server chunks (`.next/standalone/.next/server/chunks/messages_fi_json_…js`). The `Dockerfile` (`COPY . .`, `npm run build`, copies `.next/standalone` and `.next/static`) needs no change; `.dockerignore` excludes only `node_modules`, `.next` and env files, so `messages/` and `i18n/` are in the build context. `npm run i18n:check` is not part of the Docker build.
- Runtime check on the standalone server (`node server.js`, port 3055, `AUTH_SECRET` + `AUTH_TRUST_HOST`, `WebRequestSession` with a `NEXT_LOCALE` cookie): `/login` with no cookie → `lang="en"`, button "Sign in", switcher aria-label "Language"; `en` → same; `fi` → `lang="fi"`, "Kirjaudu sisään", "Kieli"; `sv` → `lang="sv"`, "Logga in", "Språk"; `xx` → English. For the API routes a valid Auth.js session cookie was needed (the proxy redirects unauthenticated requests to `/login`, so a first POST without a session returned the login HTML): a JWT was created with `encode()` from `next-auth/jwt` using the test `AUTH_SECRET` and the salt `authjs.session-token`. POST invalid JSON to `/api/chat`: no cookie / `en` → `{"error":"Invalid JSON body."}`; `fi` → `{"error":"Virheellinen JSON-runko."}`; `sv` → `{"error":"Ogiltig JSON-kropp."}`; all status 400. `/api/chat/rag` with `fi` and `sv` gave the same translated messages. The temporary test script was deleted and the server stopped.
- Cookie and logout: `logout()` in `app/actions/auth.ts` only calls `signOut({ redirectTo: "/login" })`; `Header.tsx` calls `clearAllSessionState()` on submit, which removes only `sessionStorage` keys starting with the `aidemo:` prefix (`lib/session-store.ts`). Nothing in `ui/` deletes cookies or reads/writes `document.cookie`; `NEXT_LOCALE` is only written by the `setLocale` server action. So the language survives logout by code inspection. The real browser flow was not run.
- Tooling note: starting the server with `Start-Process … -RedirectStandardOutput` made the first command call wait until it timed out (the tool waits for the child process); the server itself was running fine. For later work, use the `background: true` option of `execute_command` for servers.

**Follow-up candidates (not done, outside the scope of this sub-task)**
- `ui/auth.config.ts` returns `{ error: "Forbidden" }` (403) from the Edge proxy for non-writer write requests. It is English only. Translating it would need the locale in the Edge runtime (read the cookie from `request.cookies` and use a small lookup); `next-intl`'s `getTranslations` is not available there.
- The ICU checker verifies placeholder names and types but not plural categories (`one`/`other`/`few`…). A language that needs more categories is allowed, as documented in the README.

**Expected Outcomes**
- `npm run i18n:check` fails when any language file is missing keys, has extra keys, or has different ICU placeholders compared with `en.json`.
- A short guide, `ui/messages/README.md`, explains how to add a language.
- The app builds, lints and runs in all three languages.

**Todo List**
- Create `ui/scripts/check-i18n.mjs`. It compares every registry language with `en.json` for missing keys, extra keys, empty values and mismatched `{placeholders}`.
- Add the `i18n:check` script to `ui/package.json`.
- Write `ui/messages/README.md`: the three steps to add a language, the key naming conventions, ICU plural examples, and a note that language names are not translated.
- Run `npm run lint`, `npm run i18n:check` and `npm run build` in `ui/`.
- Grep for remaining hardcoded English literals in `ui/app` and `ui/components`.
- Verify the Docker/standalone build includes `messages/*.json` and that the locale loads there.
- Manual test: switch language on the login page → log in → switch in the header → log out → log in again; the language must be remembered.

**Relevant Context**
- `ui/package.json`, `ui/Dockerfile` (builds with `COPY . .` and a standalone output), `ui/messages/`.

---

## Final Summary

**Result:** the `ui/` app is multi-language (English default, Finnish, Swedish) with one JSON file per language in `ui/messages/`. The locale comes from the `NEXT_LOCALE` cookie (1 year, `path=/`, `SameSite=Lax`), set by the `setLocale` server action. Nothing is stored on the server.

**What was built**
- `next-intl` without locale routing; registry in `ui/i18n/config.ts`; request config in `ui/i18n/request.ts`; typed message keys via `ui/global.d.ts`.
- `LanguageSwitcher` in the header (next to the username) and on the login page. Language names are native and come from the registry.
- Translated: login, header, sidebar, documents area, stats pages and charts, chat, RAG chat (steps, sources, settings), System page, and the error messages of the API routes (including NDJSON stream errors). Dates, numbers and percentages use the active locale; counts use ICU plurals.
- `npm run i18n:check` (`ui/scripts/check-i18n.mjs`): registry vs files, missing/extra keys, empty values, ICU placeholder mismatches. 329 keys per language today.
- `ui/messages/README.md`: how to add a language (copy the file, add one registry entry, run the check), key conventions, ICU examples.

**How to add a language:** copy `en.json` to `<code>.json`, add `{ code, nativeName }` to `ui/i18n/config.ts`, run `npm run i18n:check`. No component code changes.

**Verified automatically**
- `npm run i18n:check` passes; negative tests fail as expected (missing key, extra key, empty value, placeholder mismatch, registered language without file, file without registry entry).
- `npm run build` passes (TypeScript checks all message keys against `en.json`). `npm run lint`: only the 6 errors and 7 warnings that existed before this work.
- Standalone server: messages are bundled into the server chunks; `/login` renders in en/fi/sv per cookie and falls back to English for an unknown cookie; `/api/chat` and `/api/chat/rag` return translated errors for `fi` and `sv`.
- Dockerfile needs no change. No code in `ui/` deletes the cookie on logout.

**Could only be tested manually in a browser (not done here)**
- Visual layout with long Finnish/Swedish labels: sidebar (`w-64`), header health text, filter inputs (`w-36`) with long placeholders, card labels, System page info rows, chat settings panel, step indicators, sources panel.
- Switcher behaviour: opening the dropdown, choosing a language, immediate re-render after `router.refresh()`, the tooltip on the login page (outside `TooltipProvider`), keyboard use.
- Login → logout → login persistence: choose a language on the login page, log in, change it in the header, log out, log in again. Also check that the cookie appears in the browser dev tools with a 1-year expiry.
- Chat state restored from `sessionStorage` after a language change (steps and detail modes are stored as codes, so they should re-render in the new language).
- The 403 `{"error":"Forbidden"}` from `ui/auth.config.ts` remains English (see follow-up candidates in sub-task 8).
