const providerHosts = [
  "google.com",
  "bing.com",
  "duckduckgo.com",
  "search.brave.com",
  "brave.com",
];

function decodeBingTarget(value: string): string | null {
  try {
    const encoded = value.startsWith("a1") ? value.slice(2) : value;
    const decoded = Buffer.from(encoded, "base64url").toString("utf8");
    return /^https?:\/\//i.test(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

export function unwrapSearchResultUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  const hostname = parsed.hostname.toLowerCase().replace(/^www\./, "");

  if (hostname.endsWith("duckduckgo.com")) {
    const target = parsed.searchParams.get("uddg");
    if (target) return decodeURIComponent(target);
  }

  if (hostname.endsWith("bing.com")) {
    const target = parsed.searchParams.get("u");
    const decoded = target ? decodeBingTarget(target) : null;
    if (decoded) return decoded;
  }

  if (hostname.endsWith("google.com") && parsed.pathname === "/url") {
    const target = parsed.searchParams.get("q") ?? parsed.searchParams.get("url");
    if (target) return target;
  }

  return rawUrl;
}

export function isSearchProviderHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^www\./, "");
  return providerHosts.some((provider) => normalized === provider || normalized.endsWith(`.${provider}`));
}
