# UI messages (translations)

One JSON file per language: `en.json`, `fi.json`, `sv.json`, …
`en.json` is the **reference file**. Every other file must have exactly the same keys.

The UI uses [`next-intl`](https://next-intl.dev) without locale routing. The language is read from the
`NEXT_LOCALE` cookie (default: `en`). Messages are loaded in `ui/i18n/request.ts`.

## Add a language (3 steps)

1. **Copy and translate.** Copy `ui/messages/en.json` to `ui/messages/<code>.json` (for example `de.json`)
   and translate the values. Keep the keys unchanged.
2. **Register it.** Add one entry to the `locales` array in `ui/i18n/config.ts`:

   ```ts
   { code: "de", nativeName: "Deutsch" },
   ```

3. **Check it.** From `ui/`, run:

   ```bash
   npm run i18n:check
   ```

That is all. No component code changes are needed. The language switcher (header and login page) lists
every language in the registry automatically.

`npm run i18n:check` fails (exit code 1) when:

- a language is in the registry but has no file, or a file has no registry entry;
- a file is missing a key that `en.json` has, or has an extra key;
- a value is empty;
- the ICU `{placeholders}` of a value differ from the English value (names or types, for example
  `{count}` vs `{n}`, or `plural` vs a plain argument).

## Language names are not translated

The names in the switcher come from `nativeName` in `ui/i18n/config.ts` ("English", "Suomi", "Svenska").
They are always shown in their own language, so a user can find their language even when the UI is in a
language they do not read. Do not add language names to the message files.

## Key naming conventions

- Keys are `camelCase`, grouped by area in a top-level namespace: `login`, `header`, `sidebar`,
  `documents`, `stats`, `chat`, `rag`, `system`, `errors`, `common`, `languageSwitcher`, `metadata`.
- Put strings that several areas share in `common` (for example `common.connected`,
  `common.documentTypes.<slug>`) instead of duplicating them.
- Names describe the meaning, not the English text: `login.invalidCredentials`, not `login.wrongPassword`.
- Values that depend on a runtime code are keyed by that code, so the UI looks them up by key and never
  by English text: `rag.steps.<step>`, `rag.modes.<mode>`, `documents.metadataKeys.<field>`,
  `documents.filterFieldLabels.<slug>.<field>`, `common.documentTypes.<slug>`.
- Lists of strings are arrays (`documents.suggestedQuestions.<slug>`); all languages must have the same
  number of items.
- API-route error messages live in `errors.*`.
- When you add a key, add it to `en.json` first (the TypeScript `Messages` type comes from it, so an
  unknown key fails the build), then to every other language file.

## ICU syntax

Messages use ICU MessageFormat. Placeholder names must be identical in every language; only the text
around them is translated.

Interpolation:

```json
"failedToLoad": "Failed to load documents: {error}"
```

Plurals (English has `one` and `other`; other languages can use more categories, such as `few` or `many`,
if their grammar needs them):

```json
"documentCount": "{count, plural, one {# document} other {# documents}}"
```

```json
"documentCount": "{count, plural, one {# dokumentti} other {# dokumenttia}}"
```

Exact values with `=0`:

```json
"results": "{count, plural, =0 {No results} one {# result} other {# results}}"
```

Select:

```json
"status": "{state, select, ok {Connected} other {Disconnected}}"
```

Notes:

- `#` inside a `plural` is replaced by the formatted number.
- A literal `{` or `}` must be quoted with an apostrophe: `'{'`.
- Technical values (provider names, model names, URLs, error text from the backend) are inserted as
  placeholders and are not translated.
- Keep technical terms consistent across languages (for example "LLM", "RAG", "Top-K").

## Using messages in code

- Server components and API routes: `const t = await getTranslations("namespace")` from `next-intl/server`.
- Client components: `const t = useTranslations("namespace")` from `next-intl`.
- Dates and numbers: `useFormatter()` / `getFormatter()`, not `toLocaleString()` with the browser default.
