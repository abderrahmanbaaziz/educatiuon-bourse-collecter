import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { config } from "@/lib/config";
import { canonicalizeUrl } from "@/domain/crawler/url-policy";

export type SearchEngine = "google" | "bing" | "duckduckgo";
export type BrowserSearchResult = { url: string; canonicalUrl: string; domain: string; title: string | null; snippet: string | null };

const engineHosts = /(^|\.)(google\.|bing\.com$|duckduckgo\.com$)/i;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function searchUrl(engine: SearchEngine, query: string) {
  const encoded = encodeURIComponent(query);
  if (engine === "google") return `https://www.google.com/search?q=${encoded}&num=100&filter=0`;
  if (engine === "bing") return `https://www.bing.com/search?q=${encoded}&count=50`;
  return `https://html.duckduckgo.com/html/?q=${encoded}`;
}

async function extract(page: Page, engine: SearchEngine) {
  return page.evaluate((selectedEngine) => {
    const selectors = selectedEngine === "google" ? "a:has(h3)" : selectedEngine === "bing" ? "li.b_algo h2 a" : ".result__a";
    return [...document.querySelectorAll<HTMLAnchorElement>(selectors)].map((anchor) => ({
      url: anchor.href,
      title: (anchor.textContent || "").trim() || null,
      snippet: (anchor.closest("li, .result, div[data-snhf]")?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 600) || null,
    }));
  }, engine);
}

export async function createSearchBrowser() {
  const browser: Browser = await chromium.launch({ headless: true });
  const context: BrowserContext = await browser.newContext({
    locale: "en-US",
    userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
    viewport: { width: 1365, height: 900 },
  });
  await context.route("**/*", async (route) => {
    if (["image", "media", "font"].includes(route.request().resourceType())) await route.abort();
    else await route.continue();
  });
  let first = true;
  return {
    async search(engine: SearchEngine, query: string): Promise<BrowserSearchResult[]> {
      if (!first) await sleep(config.AGGRESSIVE_SEARCH_DELAY_MS + Math.floor(Math.random() * 900));
      first = false;
      const page = await context.newPage();
      try {
        await page.goto(searchUrl(engine, query), { waitUntil: "domcontentloaded", timeout: 45_000 });
        const body = (await page.locator("body").innerText({ timeout: 10_000 })).slice(0, 5000);
        if (/captcha|unusual traffic|verify you are human|automated queries/i.test(body)) throw new Error(`${engine} requested human verification`);
        const raw = await extract(page, engine);
        const found = new Map<string, BrowserSearchResult>();
        for (const result of raw) {
          try {
            const parsed = new URL(result.url);
            const redirected = parsed.hostname.includes("duckduckgo.com") && parsed.searchParams.get("uddg") ? decodeURIComponent(parsed.searchParams.get("uddg")!) : result.url;
            const canonicalUrl = canonicalizeUrl(redirected);
            const domain = new URL(canonicalUrl).hostname.replace(/^www\./, "");
            if (engineHosts.test(domain) || found.has(canonicalUrl)) continue;
            found.set(canonicalUrl, { ...result, url: redirected, canonicalUrl, domain });
          } catch { /* malformed search result */ }
        }
        return [...found.values()].slice(0, config.AGGRESSIVE_RESULTS_PER_QUERY);
      } finally { await page.close(); }
    },
    close: () => browser.close(),
  };
}
