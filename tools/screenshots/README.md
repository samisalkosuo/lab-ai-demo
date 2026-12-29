# Project page screenshots

Takes the screenshots on the project page ([`docs/index.html`](../../docs/index.html), published with GitHub Pages) and in the main README from the running UI with [Playwright](https://playwright.dev). Run it on demand when the UI has changed. Nothing runs it automatically.

Every screenshot is taken twice, in a light and a dark theme. The project page picks the right one from the browser setting (`prefers-color-scheme`). The files are written to [`docs/screenshots/`](../../docs/screenshots) as `<name>-light.png` and `<name>-dark.png`.

## Prerequisites

- The stack is running (see the main [README](../../README.md)) and the sample data is ingested.
- Node.js and Google Chrome (or Microsoft Edge) are installed. The tool uses the installed browser, so no browser is downloaded.
- A UI user. A user with the `writer` role is best, because the readers do not see the same actions.

## Usage

```powershell
cd tools/screenshots
npm install                              # once

$env:SCREENSHOT_USER = "<ui user>"
$env:SCREENSHOT_PASSWORD = "<password>"

npm run shoot                            # all screenshots, both themes
npm run shoot -- chat translate          # only the named screenshots
npm run shoot -- --theme=dark            # only one theme (light or dark)
npm run shoot -- --list                  # list the names
```

On bash, use `export SCREENSHOT_USER=...` instead of `$env:`.

The credentials are read from the environment only. Never write them to a file in the repository.

| Variable | Default | Meaning |
|---|---|---|
| `SCREENSHOT_USER` | – (required) | UI login |
| `SCREENSHOT_PASSWORD` | – (required) | UI password |
| `BASE_URL` | `http://localhost:3000` | UI address |
| `OUT_DIR` | `<repo>/docs/screenshots` | Where the PNG files are written |
| `BROWSER_CHANNEL` | `chrome` | `msedge`, or `chromium` for the browser managed by Playwright |

A PNG file is written only when its screenshot succeeds. A failed screenshot leaves the old file in place and the command exits with a non-zero code.

## Screenshots

| Name | Page |
|---|---|
| `overview` | Overview statistics (`/stats`) |
| `knowledge-base` | Document list of a Knowledge Base |
| `knowledge-base-stats` | Statistics of a Knowledge Base |
| `knowledge-base-chat` | Scoped RAG chat on a Knowledge Base, after the answer is complete. Also used in the README. |
| `document-detail` | Document detail, rendered view |
| `chat` | General chat, after the answer is complete |
| `translate` | Translate page, after the translation is complete |

If you add or rename a screenshot, update the `<picture>` elements in [`docs/index.html`](../../docs/index.html) too.

## Changing a screenshot

The constants at the top of [`screenshots.mjs`](screenshots.mjs) set which Knowledge Base, questions and text are shown. To add a screenshot, add an entry to the `shots` object. It drives the page into the wanted state and returns the options for `page.screenshot()`.

The pages are always taken in English (`NEXT_LOCALE=en`), at 1440 px width. The dark theme is set the same way the UI's own theme toggle does it, with `carbon-theme` in `localStorage`.

## Things to know

- **The answers come from your LLM.** The chat and translate screenshots show the provider and model you have configured, including the model name in the header. Text of the answers differs between runs, and between the light and dark runs. Check the result before you commit it.
- **Custom Knowledge Bases are hidden from the sidebar**, so that your own data is not published. They still count in the overview totals and charts. For clean screenshots, delete custom Knowledge Bases first.
- The screenshots show whatever is in the database. Sample data with noisy LLM-extracted metadata gives noisy charts. The `STATS_KB` constant picks a Knowledge Base with clean data.

## Publishing the project page

The page is a single static file, so GitHub Pages needs no build. In the repository on GitHub, open **Settings → Pages**, set **Source** to *Deploy from a branch*, choose branch `main` and folder `/docs`, and save. The page is then at `https://<owner>.github.io/<repo>/`. The links in `docs/index.html` use `samisalkosuo/lab-ai-demo`. If the repository has another owner or name, replace that in the file.
