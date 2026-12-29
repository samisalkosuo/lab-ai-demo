# AGENTS.md

Project rules for AI assistants and contributors.

## Adding a language — mandatory procedure

When asked to add a language (e.g. "Add German", "Add Japanese"):

1. Determine the BCP 47 code and native name (e.g. `de` / `"Deutsch"`).
2. Run the scaffold script from the workspace root:
   ```
   node ui/scripts/add-language.mjs <code> "<nativeName>"
   ```
   This creates `ui/messages/<code>.json` (empty stubs) and registers the locale in `ui/i18n/config.ts`.
3. Write complete translations into `ui/messages/<code>.json` — **no empty values may remain**.
   Follow the ICU and key-naming rules in the section below.
4. Run `npm run i18n:check` from `ui/` and confirm it exits with code 0.

When adding a new key to `en.json`, also add it to **every** registered language file, including any recently added ones.

---

## UI internationalization (`ui/`) — mandatory

The UI is multi-language (English `en`, Finnish `fi`, Swedish `sv`) using `next-intl`.
The language is chosen by the user and stored in the `NEXT_LOCALE` cookie. Nothing language-related is stored on the server.

**Every user-visible text in `ui/` must come from `ui/messages/<locale>.json`. Never hardcode UI text.**

This applies to all new and changed UI code: labels, buttons, placeholders, tooltips, `aria-label` and `title` attributes, empty states, headings, toasts, validation messages, and error messages returned by `ui/app/api/**`.

### Rules

1. Add every new key to `en.json`, `fi.json` and `sv.json` in the same change. Write real Finnish and Swedish translations, not English copies.
2. Server components and route handlers use `getTranslations` from `next-intl/server`. Client components use `useTranslations`.
3. Group keys by area (`login.*`, `header.*`, `documents.*`, `rag.*`, `errors.*` and so on). Reuse existing `common.*` keys instead of adding duplicates. Search the message files before adding a key.
4. Use ICU syntax for dynamic text, not string concatenation. Examples: `{name}` for values and `{count, plural, one {# document} other {# documents}}` for counts.
5. Look up variable text by key, for example `t(\`rag.steps.${step}\`)`. Never map from the English wording.
6. Format dates and numbers with `useFormatter()` or `getFormatter()`, not with `toLocaleString()` or `toLocaleDateString()` without a locale.
7. Do not store translated strings in persisted state (sessionStorage, database). Store a key or code and translate it when rendering.
8. API-route error messages are translated through the `errors.*` namespace. Keep response shapes and status codes unchanged. Backend or exception text is shown after a translated prefix (`{error}`).
9. Leave technical values untranslated: provider and model names, URLs, product terms such as LLM, RAG and Top-K, and code identifiers. Language names always show in their own language and are not translated.
10. Do not hardcode language lists. The only registry is `ui/i18n/config.ts`.

### Before finishing any UI change

- `npm run i18n:check` in `ui/` passes. It checks that all language files have the same keys and placeholders.
- `npm run build` in `ui/` passes. Message keys are type-checked against `en.json`.
- `npm run lint` in `ui/` shows no new problems.
- Search the changed files for leftover English literals in JSX text and in `aria-label`, `title` and `placeholder` attributes.

### Adding a language

Use the procedure at the top of this file ("Adding a language — mandatory procedure"). The script handles file creation and registry patching; you supply the translations.
