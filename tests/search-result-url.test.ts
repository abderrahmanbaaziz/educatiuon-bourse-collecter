import { describe, expect, it } from "vitest";
import { isSearchProviderHost, unwrapSearchResultUrl } from "@/domain/aggressive/search-result-url";

describe("search result URL handling", () => {
  it("decodes Bing tracking URLs into their real destination", () => {
    const target = "https://example.edu/scholarships/computer-science";
    const encoded = `a1${Buffer.from(target).toString("base64url")}`;
    expect(unwrapSearchResultUrl(`https://www.bing.com/ck/a?u=${encoded}&ntb=1`)).toBe(target);
  });

  it("decodes DuckDuckGo and Google redirect URLs", () => {
    const target = "https://example.org/apply?id=42";
    expect(unwrapSearchResultUrl(`https://duckduckgo.com/l/?uddg=${encodeURIComponent(target)}`)).toBe(target);
    expect(unwrapSearchResultUrl(`https://www.google.com/url?q=${encodeURIComponent(target)}`)).toBe(target);
  });

  it("filters search-provider pages without rejecting ordinary domains", () => {
    expect(isSearchProviderHost("www.bing.com")).toBe(true);
    expect(isSearchProviderHost("search.brave.com")).toBe(true);
    expect(isSearchProviderHost("scholarships.example.edu")).toBe(false);
  });
});
