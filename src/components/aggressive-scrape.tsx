"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

type Query = { id: string; query: string; language: string; engine: string; status: string; resultCount: number; newUrlCount: number; error: string | null };
type Result = { id: string; url: string; domain: string; title: string | null; queryIds: string[]; occurrences: number; crawlError: string | null; discoveryCrawlJob: { status: string; error: string | null } | null; aiCrawlJob: { status: string; error: string | null; scholarships: Array<{ id: string; title: string; status: string; rejectionReason: string | null; applicationUrl: string | null }> } | null };
type Campaign = { id: string; request: string; queryTarget: number; engines: string[]; status: string; generatedQueryCount: number; executedQueryCount: number; failedQueryCount: number; resultCount: number; uniqueUrlCount: number; uniqueDomainCount: number; crawlQueuedCount: number; crawlCompletedCount: number; aiQueuedCount: number; aiCompletedCount: number; error: string | null; createdAt: string; queries: Query[]; results: Result[] };

const active = new Set(["QUEUED", "SEARCHING", "CRAWLING", "AI_RUNNING"]);
const label = (value: string) => value.replaceAll("_", " ").toLowerCase().replace(/^./, (letter) => letter.toUpperCase());
const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

async function responseBody(response: Response): Promise<Record<string, unknown> | Campaign[]> {
  const text = await response.text();
  if (!text) return { error: `Server returned HTTP ${response.status}` };
  try { return JSON.parse(text) as Record<string, unknown> | Campaign[]; }
  catch { return { error: `Server returned an unreadable response (HTTP ${response.status})` }; }
}

export function AggressiveScrape() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/aggressive-discoveries", { cache: "no-store" });
      const body = await responseBody(response);
      if (!response.ok || !Array.isArray(body)) throw new Error(typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : "Could not load campaigns");
      setCampaigns(body); setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load campaigns"); }
  }, []);

  useEffect(() => { void load(); }, [load]);
  const hasActive = useMemo(() => campaigns.some((campaign) => active.has(campaign.status)), [campaigns]);
  useEffect(() => { if (!hasActive) return; const timer = window.setInterval(() => void load(), 8000); return () => window.clearInterval(timer); }, [hasActive, load]);

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    const engines = ["google", "bing", "duckduckgo"].filter((engine) => form.get(engine) === "on");
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/aggressive-discoveries", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ request: form.get("request"), queryTarget: Number(form.get("queryTarget")), engines }) });
      const body = await responseBody(response); if (!response.ok) throw new Error(!Array.isArray(body) && typeof body.error === "string" ? body.error : "Could not start discovery");
      setMessage("Browser discovery queued. AI is off until you approve it here."); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not start discovery"); }
    finally { setBusy(false); }
  }

  async function action(id: string, kind: "approve" | "cancel") {
    if (kind === "approve" && !window.confirm("Run AI validation on the successfully crawled URLs? This can use your AI budget.")) return;
    if (kind === "cancel" && !window.confirm("Stop this campaign and all crawler jobs created by it?")) return;
    setBusy(true); setError("");
    try { const response = await fetch(`/api/aggressive-discoveries/${id}/${kind}`, { method: "POST" }); const body = await responseBody(response); if (!response.ok) throw new Error(!Array.isArray(body) && typeof body.error === "string" ? body.error : "Action failed"); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Action failed"); }
    finally { setBusy(false); }
  }

  return <div className="aggressive-stack">
    <section className="aggressive-intro" aria-labelledby="aggressive-plan">
      <div><span className="phase-number">01</span><h2 id="aggressive-plan">Search wide, without AI</h2><p>Simple English, French, and Arabic searches run through Chromium. Results are deduplicated, safety checked, and crawled deterministically.</p></div>
      <div><span className="phase-number">02</span><h2>Pause for your decision</h2><p>The campaign stops at “Ready for AI.” Nothing is sent to the model until you approve it.</p></div>
      <div><span className="phase-number">03</span><h2>Validate strictly</h2><p>AI finds the direct application page and enforces scholarship, open application, and confirmed Algeria eligibility rules.</p></div>
    </section>

    <section className="panel aggressive-launch">
      <div className="panel-heading"><div><h2>Start a browser campaign</h2><p>One campaign runs at a time so it can safely continue overnight.</p></div><span className="no-ai-chip">AI OFF</span></div>
      <form className="aggressive-form" onSubmit={start}>
        <label className="wide">What are you looking for?<input name="request" required minLength={3} defaultValue="computer science" placeholder="computer science, medicine, renewable energy…" /></label>
        <label>Number of simple searches<input name="queryTarget" type="number" min="10" max="1000" defaultValue="250" /></label>
        <fieldset><legend>Search engines</legend><label><input type="checkbox" name="google" defaultChecked /> Google</label><label><input type="checkbox" name="bing" defaultChecked /> Bing</label><label><input type="checkbox" name="duckduckgo" defaultChecked /> DuckDuckGo</label></fieldset>
        <button className="button" disabled={busy || hasActive}>{busy ? "Working…" : hasActive ? "Campaign already running" : "Start aggressive scrape"}</button>
      </form>
      <p className="quiet-note">Search engines may show a CAPTCHA or throttle automation. Every finished query is checkpointed; failures remain visible and do not erase collected links.</p>
      {message && <p className="form-message" role="status">{message}</p>}{error && <p className="query-error" role="alert">{error}</p>}
    </section>

    <section className="campaign-list" aria-label="Aggressive scrape campaigns">
      {campaigns.length ? campaigns.map((campaign) => {
        const queryPercent = campaign.generatedQueryCount ? Math.round(campaign.executedQueryCount / campaign.generatedQueryCount * 100) : 0;
        const crawlPercent = campaign.crawlQueuedCount ? Math.round(campaign.crawlCompletedCount / campaign.crawlQueuedCount * 100) : 0;
        const engineSummary = campaign.engines.map((engine) => ({ engine, count: campaign.queries.filter((query) => query.engine === engine && query.status === "SUCCEEDED").length, results: campaign.queries.filter((query) => query.engine === engine).reduce((sum, query) => sum + query.resultCount, 0) }));
        return <article className="panel campaign" key={campaign.id}>
          <header className="campaign-header"><div><span className="eyebrow">{date.format(new Date(campaign.createdAt))}</span><h2>{campaign.request}</h2></div><span className={`badge ${campaign.status === "READY_FOR_AI" || campaign.status === "COMPLETED" ? "good" : campaign.status === "FAILED" ? "warn" : ""}`}>{label(campaign.status)}</span></header>
          <div className="campaign-progress"><div><span>Searches</span><strong>{campaign.executedQueryCount} / {campaign.generatedQueryCount}</strong><progress value={queryPercent} max="100" /></div><div><span>Initial crawls</span><strong>{campaign.crawlCompletedCount} / {campaign.crawlQueuedCount}</strong><progress value={crawlPercent} max="100" /></div><div><span>Unique links</span><strong>{campaign.uniqueUrlCount}</strong><small>{campaign.uniqueDomainCount} domains · {campaign.failedQueryCount} failed queries</small></div><div><span>AI validations</span><strong>{campaign.aiCompletedCount} / {campaign.aiQueuedCount}</strong><small>{campaign.status === "READY_FOR_AI" ? "Waiting for approval" : campaign.aiQueuedCount ? "Strict filtering" : "Not authorized"}</small></div></div>
          <div className="engine-strip">{engineSummary.map((item) => <div key={item.engine}><strong>{label(item.engine)}</strong><span>{item.count} searches · {item.results} results</span></div>)}</div>
          {campaign.status === "READY_FOR_AI" && <div className="approval-gate"><div><strong>Collection finished. AI is still off.</strong><p>Review the query and URL samples below. Approve only when you want direct application and Algeria-eligibility validation.</p></div><button className="button" disabled={busy} onClick={() => void action(campaign.id, "approve")}>Approve AI validation</button></div>}
          {campaign.error && <p className="query-error">{campaign.error}</p>}
          <details className="campaign-details"><summary>Inspect {campaign.queries.length} queries and {campaign.results.length} top URLs</summary><div className="campaign-inspector">
            <div><h3>Generated queries</h3><div className="compact-list">{campaign.queries.map((query) => {
              const queryResults = campaign.results.filter((result) => result.queryIds.includes(query.id));
              const domains = new Set(queryResults.map((result) => result.domain)).size;
              return <div key={query.id}><span className="engine-code">{query.engine.slice(0, 2).toUpperCase()}</span><span>{query.query}</span><small>{query.resultCount} results · {query.newUrlCount} new · {domains} websites shown{query.error ? ` · ${query.error}` : ""}</small>{queryResults.length > 0 && <details className="query-url-sample"><summary>Inspect URLs from this query</summary>{queryResults.slice(0, 12).map((result) => <p key={`${query.id}-${result.id}`}><a href={result.url} target="_blank" rel="noreferrer">{result.domain}</a><span className={result.crawlError ? "badge warn" : "badge"}>{result.crawlError ? "Not queued" : label(result.discoveryCrawlJob?.status || "Collected")}</span></p>)}</details>}</div>;
            })}</div></div>
            <div><h3>Collected URLs</h3><div className="compact-list urls">{campaign.results.map((result) => <div key={result.id}><span className="engine-code">×{result.occurrences}</span><a href={result.url} target="_blank" rel="noreferrer">{result.title || result.url}</a><small>{result.domain} · crawl {label(result.discoveryCrawlJob?.status || "not queued")}{result.aiCrawlJob ? ` · AI ${label(result.aiCrawlJob.status)}` : ""}</small>{result.crawlError && <small className="crawl-error">Not queued: {result.crawlError}</small>}{result.aiCrawlJob?.scholarships.map((item) => <small key={item.id}>{item.status}: {item.title}{item.applicationUrl ? <> · <a href={item.applicationUrl} target="_blank" rel="noreferrer">apply</a></> : ""}{item.rejectionReason ? ` · ${item.rejectionReason}` : ""}</small>)}</div>)}</div></div>
          </div></details>
          {active.has(campaign.status) && <div className="campaign-actions"><button className="button button-danger" disabled={busy} onClick={() => void action(campaign.id, "cancel")}>Stop campaign</button></div>}
        </article>;
      }) : <div className="empty">No aggressive campaigns yet.</div>}
    </section>
  </div>;
}
