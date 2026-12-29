// Takes the screenshots of the running UI for the GitHub Pages site and the README with Playwright.
// Every screenshot is taken in a light and a dark theme: <name>-light.png and <name>-dark.png.
//
//   cd tools/screenshots && npm install      (once)
//   npm run shoot                             all screenshots, both themes
//   npm run shoot -- chat translate           only the named ones
//   npm run shoot -- --theme=dark             only one theme (light or dark)
//   npm run shoot -- --list                   list the names
//
// Needs the stack to be running and a login:
//   SCREENSHOT_USER, SCREENSHOT_PASSWORD   required, never stored anywhere
//   BASE_URL                               default http://localhost:3000
//   OUT_DIR                                default <repo>/docs/screenshots
//   BROWSER_CHANNEL                        default "chrome"; "msedge", or "chromium"
//                                          for the Playwright-managed browser
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const BASE_URL = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const OUT_DIR = resolve(process.env.OUT_DIR ?? join(here, "..", "..", "docs", "screenshots"));
const CHANNEL = process.env.BROWSER_CHANNEL ?? "chrome";
const USER = process.env.SCREENSHOT_USER;
const PASSWORD = process.env.SCREENSHOT_PASSWORD;

// What the screenshots show. Change these and re-run to update them.
const KB = "doctor-visit"; // list, document and chat screenshots
const STATS_KB = "building-inspection"; // statistics screenshot
const KB_QUESTION = "Which patients had the highest severity level and what were their symptoms?";
const CHAT_QUESTION = "Explain retrieval-augmented generation (RAG) in three short sentences.";
const TRANSLATE_TEXT =
  "Retrieval-augmented generation lets a language model answer questions using your own documents. " +
  "The documents are split into chunks, stored as vectors in Db2 and searched by meaning.";

const SIZE = { width: 1440, height: 900 };
// The UI stores its theme in localStorage under "carbon-theme": "white" (light) or "g100" (dark).
const THEMES = { light: "white", dark: "g100" };
const ANSWER_TIMEOUT_MS = 240_000;
// Knowledge bases that ship with the project. Any other knowledge base is user data
// and is hidden from the sidebar so it does not end up in public screenshots.
const BUILT_IN_KBS = [
  "building-inspection",
  "doctor-visit",
  "project-update",
  "social-services-visit",
  "traffic-incident",
];

/** Opens a page, waits for data and charts to load and hides non-built-in knowledge bases. */
async function open(page, path) {
  await page.goto(`${BASE_URL}${path}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  await page.evaluate((builtIn) => {
    for (const a of document.querySelectorAll('a[href^="/knowledge-bases/"]')) {
      const parts = a.getAttribute("href").split("/");
      if (parts.length === 3 && parts[2] && !builtIn.includes(parts[2])) {
        (a.closest("li") ?? a).style.display = "none";
      }
    }
  }, BUILT_IN_KBS);
}

/** Each shot drives the UI into the wanted state and returns the page.screenshot() options. */
const shots = {
  overview: async (page) => {
    await open(page, "/stats");
    return { fullPage: true };
  },

  "knowledge-base": async (page) => {
    await open(page, `/knowledge-bases/${KB}`);
    return {};
  },

  "knowledge-base-stats": async (page) => {
    await open(page, `/knowledge-bases/${STATS_KB}/stats`);
    return { fullPage: true };
  },

  "knowledge-base-chat": async (page) => {
    await page.setViewportSize({ width: SIZE.width, height: 1150 });
    await open(page, `/knowledge-bases/${KB}`);
    await page.getByRole("button", { name: "Chat", exact: true }).click();
    await page.fill("#rag-chat-input", KB_QUESTION);
    await page.keyboard.press("Enter");
    const stop = page.getByRole("button", { name: "Stop" });
    await stop.waitFor({ state: "visible", timeout: 30_000 }).catch(() => {});
    await stop.waitFor({ state: "detached", timeout: ANSWER_TIMEOUT_MS });
    await page.waitForTimeout(800);
    // Show the question and the start of the answer instead of the end of a long answer.
    // Scroll only the chat panel (not the whole page) so the page heading stays visible.
    await page.getByText(KB_QUESTION).first().evaluate((el) => {
      let scroller = el.parentElement;
      while (scroller && !(scroller.scrollHeight > scroller.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(scroller).overflowY))) {
        scroller = scroller.parentElement;
      }
      if (scroller) {
        scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 12;
      }
      window.scrollTo(0, 0);
      for (const main of document.querySelectorAll("main")) main.scrollTop = 0;
    });
    await page.waitForTimeout(300);
    return {};
  },

  "document-detail": async (page) => {
    await open(page, `/knowledge-bases/${KB}`);
    const href = await page
      .locator(`main a[href^="/knowledge-bases/${KB}/"]:not([href$="/stats"])`)
      .first()
      .getAttribute("href");
    await open(page, href);
    await page.getByText("Rendered", { exact: true }).first().click();
    await page.waitForTimeout(500);
    return {};
  },

  chat: async (page) => {
    await open(page, "/chat");
    await page.fill("#chat-input", CHAT_QUESTION);
    await page.keyboard.press("Enter");
    await page.getByText(CHAT_QUESTION).first().waitFor({ timeout: 10_000 });
    // The input is disabled while the answer is loading.
    await page.waitForFunction(
      () => {
        const input = document.querySelector("#chat-input");
        return input && !input.disabled;
      },
      undefined,
      { timeout: ANSWER_TIMEOUT_MS }
    );
    await page.waitForTimeout(800);
    return {};
  },

  translate: async (page) => {
    await open(page, "/tools/translate");
    await page.getByPlaceholder("Type or paste text to translate…").fill(TRANSLATE_TEXT);
    const isTranslateEnabled = () => {
      const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "Translate");
      return Boolean(b) && !b.disabled;
    };
    await page.getByRole("button", { name: "Translate", exact: true }).click();
    await page.getByText("Translation will appear here.").waitFor({ state: "hidden", timeout: ANSWER_TIMEOUT_MS });
    await page.waitForFunction(isTranslateEnabled, undefined, { timeout: ANSWER_TIMEOUT_MS });
    await page.waitForTimeout(800);
    return {};
  },
};

/** Logs in with a fresh browser context in the given theme. Returns { context, page } or null. */
async function login(browser, theme) {
  const context = await browser.newContext({
    viewport: SIZE,
    colorScheme: theme,
    deviceScaleFactor: 1,
  });
  await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: BASE_URL }]);
  await context.addInitScript((value) => {
    try {
      localStorage.setItem("carbon-theme", value);
    } catch {
      // storage not available on this page
    }
  }, THEMES[theme]);
  const page = await context.newPage();
  await page.goto(`${BASE_URL}/login`);
  await page.fill("#username", USER);
  await page.fill("#password", PASSWORD);
  await page.click("button[type=submit]");
  try {
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
  } catch {
    await context.close();
    return null;
  }
  return { context, page };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--list")) {
    console.log(Object.keys(shots).join("\n"));
    return 0;
  }
  const themeArg = args.find((a) => a.startsWith("--theme="))?.slice("--theme=".length);
  if (themeArg && !(themeArg in THEMES)) {
    console.error(`Unknown theme: ${themeArg}. Use ${Object.keys(THEMES).join(" or ")}.`);
    return 2;
  }
  const requested = args.filter((a) => !a.startsWith("--theme="));
  const unknown = requested.filter((a) => !(a in shots));
  if (unknown.length) {
    console.error(`Unknown screenshot(s): ${unknown.join(", ")}. Available: ${Object.keys(shots).join(", ")}`);
    return 2;
  }
  if (!USER || !PASSWORD) {
    console.error("Set SCREENSHOT_USER and SCREENSHOT_PASSWORD (a UI user, preferably with the writer role).");
    return 2;
  }
  const names = requested.length ? requested : Object.keys(shots);
  const themes = themeArg ? [themeArg] : Object.keys(THEMES);
  mkdirSync(OUT_DIR, { recursive: true });

  const browser = await chromium.launch(CHANNEL === "chromium" ? {} : { channel: CHANNEL });
  let failed = 0;
  for (const theme of themes) {
    const session = await login(browser, theme);
    if (!session) {
      console.error(`Login failed at ${BASE_URL}. Check SCREENSHOT_USER and SCREENSHOT_PASSWORD.`);
      await browser.close();
      return 1;
    }
    const { context, page } = session;
    for (const name of names) {
      const started = Date.now();
      try {
        await page.setViewportSize(SIZE);
        const options = await shots[name](page);
        await page.screenshot({ ...options, path: join(OUT_DIR, `${name}-${theme}.png`) });
        console.log(`ok      ${name}-${theme} (${Math.round((Date.now() - started) / 1000)}s)`);
      } catch (err) {
        failed++;
        console.error(`FAILED  ${name}-${theme}: ${String(err.message).split("\n")[0]}`);
      }
    }
    await context.close();
  }
  await browser.close();
  console.log(failed ? `${failed} failed.` : `Done. Screenshots are in ${OUT_DIR}`);
  return failed ? 1 : 0;
}

process.exit(await main());
