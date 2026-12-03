import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { config } from "@/lib/config";
import { canonicalizeUrl } from "@/domain/crawler/url-policy";
import { isSearchProviderHost, unwrapSearchResultUrl } from "./search-result-url";

export type SearchEngine = "google" | "bing" | "duckduckgo";
type SearchProvider = SearchEngine | "brave";
export type BrowserSearchResult = { url: string; canonicalUrl: string; domain: string; title: string | null; snippet: string | null };
export type BrowserSearchOutcome = { results: BrowserSearchResult[]; provider: SearchProvider; warning: string | null };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class ProviderBlockedError extends Error {}

function searchUrl(engine: SearchProvider, query: string) {
  const encoded = encodeURIComponent(query);
  if (engine === "google") return `https://www.google.com/search?q=${encoded}&num=100&filter=0&hl=en&gl=dz&pws=0`;
  if (engine === "bing") return `https://www.bing.com/search?q=${encoded}&count=50&setlang=en`;
  if (engine === "brave") return `https://search.brave.com/search?q=${encoded}&source=web`;
  return `https://html.duckduckgo.com/html/?q=${encoded}`;
}

async function extract(page: Page, engine: SearchProvider) {
  return page.evaluate((selectedEngine) => {
    const selectors = selectedEngine === "google"
      ? "a:has(h3)"
      : selectedEngine === "bing"
        ? "li.b_algo h2 a"
        : selectedEngine === "brave"
          ? "main a[href^='http'][target='_self']:not(.source)"
          : ".result__a";
    return [...document.querySelectorAll<HTMLAnchorElement>(selectors)].map((anchor) => ({
      url: anchor.href,
      title: (anchor.querySelector("h3, .title")?.textContent || anchor.textContent || "").replace(/\s+/g, " ").trim().slice(0, 300) || null,
      snippet: (anchor.closest("li, article, .result, .snippet, div[data-snhf]")?.textContent || anchor.parentElement?.parentElement?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 600) || null,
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
  const blockedProviders = new Map<SearchProvider, string>();
  let first = true;

  async function runSearch(provider: SearchProvider, query: string): Promise<BrowserSearchResult[]> {
    const blockedReason = blockedProviders.get(provider);
    if (blockedReason) throw new ProviderBlockedError(blockedReason);
    const page = await context.newPage();
    try {
      const response = await page.goto(searchUrl(provider, query), { waitUntil: "domcontentloaded", timeout: 45_000 });
      const body = (await page.locator("body").innerText({ timeout: 10_000 })).slice(0, 10_000);
      const blocked = response && response.status() >= 400 || /captcha|unusual traffic|verify you are human|automated queries|verification required|anonymized error code/i.test(body);
      if (blocked) {
        const reason = `${provider} blocked automated search from this server`;
        blockedProviders.set(provider, reason);
        throw new ProviderBlockedError(reason);
      }
      const raw = await extract(page, provider);
      const found = new Map<string, BrowserSearchResult>();
      for (const result of raw) {
        try {
          const targetUrl = unwrapSearchResultUrl(result.url);
          const canonicalUrl = canonicalizeUrl(targetUrl);
          const domain = new URL(canonicalUrl).hostname.replace(/^www\./, "");
          if (isSearchProviderHost(domain) || found.has(canonicalUrl)) continue;
          found.set(canonicalUrl, { ...result, url: targetUrl, canonicalUrl, domain });
        } catch { /* malformed search result */ }
      }
      const results = [...found.values()].slice(0, config.AGGRESSIVE_RESULTS_PER_QUERY);
      if (!results.length) throw new Error(`${provider} returned no usable search results`);
      return results;
    } finally {
      await page.close();
    }
  }

  return {
    async search(engine: SearchEngine, query: string): Promise<BrowserSearchOutcome> {
      if (!first) await sleep(config.AGGRESSIVE_SEARCH_DELAY_MS + Math.floor(Math.random() * 900));
      first = false;
      try {
        return { results: await runSearch(engine, query), provider: engine, warning: null };
      } catch (primaryError) {
        if (engine === "bing") throw primaryError;
        const primaryMessage = primaryError instanceof Error ? primaryError.message : String(primaryError);
        const fallbackProviders: SearchProvider[] = ["brave", "bing"];
        const fallbackErrors: string[] = [];
        for (const provider of fallbackProviders) {
          try {
            const results = await runSearch(provider, query);
            return { results, provider, warning: `${primaryMessage}; ${provider} fallback used` };
          } catch (fallbackError) {
            fallbackErrors.push(fallbackError instanceof Error ? fallbackError.message : String(fallbackError));
          }
        }
        throw new Error(`${primaryMessage}; fallbacks failed: ${fallbackErrors.join("; ")}`);
      }
    },
    close: () => browser.close(),
  };
}
