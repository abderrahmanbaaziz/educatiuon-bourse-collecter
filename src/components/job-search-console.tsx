"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

type Job = {
  id: string; title: string; company: string; location: string | null; source: string | null; description: string | null;
  shareUrl: string | null; applyUrl: string | null; workplaceType: string | null; employmentType: string | null;
  seniorityLevel: string | null; experienceRequired: string | null; postedAtLabel: string | null; techScore: number; matchedSkills: string[];
  accessStatus: string; accessReason: string | null; visaSponsorship: boolean | null;
  aiReviewed: boolean; aiMatch: boolean | null; aiReviewReason: string | null;
};
type CountryOption = { code: string; name: string; nativeName: string };
type SearchResult = { id: string; position: number; locationQuery: string | null; accepted: boolean; rejectionReason: string | null; job: Job };
type SearchRun = {
  id: string; query: string; locations: string[]; skills: string[]; workplaceTypes: string[]; employmentTypes: string[];
  seniorityLevels: string[]; accessMode: string; postedWithinDays: number | null; maxResults: number; status: string;
  paidSearchCount: number; resultCount: number; matchedCount: number; rejectedCount: number; newJobCount: number;
  completionNote: string | null; error: string | null; createdAt: string; results: SearchResult[];
};

const activeStatuses = new Set(["QUEUED", "RUNNING"]);
const formatDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
const label = (value: string) => value.replaceAll("_", " ").toLocaleLowerCase("en-US").replace(/^./, (letter) => letter.toUpperCase());
const splitList = (value: FormDataEntryValue | null) => String(value ?? "").split(/[,\n]/).map((item) => item.trim()).filter(Boolean);

async function readResponse(response: Response): Promise<SearchRun[] | { error?: string }> {
  const text = await response.text();
  if (!text) return { error: `Server returned HTTP ${response.status}` };
  try { return JSON.parse(text) as SearchRun[] | { error?: string }; }
  catch { return { error: `Server returned an unreadable response (HTTP ${response.status})` }; }
}

function FilterChecks({ legend, name, values }: { legend: string; name: string; values: string[] }) {
  return <fieldset className="job-checks"><legend>{legend}</legend>{values.map((value) => <label key={value}><input type="checkbox" name={name} value={value} />{value}</label>)}</fieldset>;
}

function LocationSelector({ selected, onChange }: { selected: string[]; onChange: (locations: string[]) => void }) {
  const [countries, setCountries] = useState<CountryOption[]>([{ code: "DZ", name: "Algeria", nativeName: "الجزائر" }]);
  const [query, setQuery] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/job-locations", { signal: controller.signal })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error("Could not load countries")))
      .then((body: CountryOption[]) => setCountries(body))
      .catch((error: unknown) => { if (!(error instanceof DOMException && error.name === "AbortError")) setCountries((current) => current); });
    return () => controller.abort();
  }, []);

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("en-US");
    return needle ? countries.filter((country) => `${country.name} ${country.nativeName} ${country.code}`.toLocaleLowerCase("en-US").includes(needle)) : countries;
  }, [countries, query]);

  function toggle(country: string) {
    onChange(selected.includes(country) ? selected.filter((item) => item !== country) : [...selected, country]);
  }

  return <div className="job-location-field job-wide">
    <span className="job-field-label">Locations <small>Select one or more countries; cities and provinces are resolved automatically.</small></span>
    <details className="location-picker">
      <summary>{selected.length ? selected.join(", ") : "Any location"}<span>{selected.length} selected</span></summary>
      <div className="location-picker-menu">
        <label className="location-search"><span className="sr-only">Search countries</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search countries" /></label>
        <div className="location-options" role="group" aria-label="Available countries">
          {visible.map((country) => <label key={country.code}><input type="checkbox" checked={selected.includes(country.name)} onChange={() => toggle(country.name)} /><span><strong>{country.name}</strong>{country.nativeName !== country.name && <small>{country.nativeName}</small>}</span></label>)}
          {!visible.length && <p>No countries match “{query}”.</p>}
        </div>
        <div className="location-picker-footer"><span>{selected.length} countr{selected.length === 1 ? "y" : "ies"} selected</span><button type="button" className="text-action" onClick={() => onChange([])}>Clear</button></div>
      </div>
    </details>
    <input type="hidden" name="locations" value={selected.join(",")} />
  </div>;
}

export function JobSearchConsole() {
  const [runs, setRuns] = useState<SearchRun[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [resultMode, setResultMode] = useState<"matches" | "all" | "rejected">("all");
  const [selectedLocations, setSelectedLocations] = useState<string[]>(["Algeria"]);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/job-searches", { cache: "no-store" });
      const body = await readResponse(response);
      if (!response.ok || !Array.isArray(body)) throw new Error(!Array.isArray(body) && body.error ? body.error : "Could not load job searches");
      setRuns(body); setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load job searches"); }
  }, []);

  useEffect(() => { void load(); }, [load]);
  const hasActive = useMemo(() => runs.some((run) => activeStatuses.has(run.status)), [runs]);
  useEffect(() => { if (!hasActive) return; const timer = window.setInterval(() => void load(), 5000); return () => window.clearInterval(timer); }, [hasActive, load]);

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setError(""); setMessage("");
    try {
      const payload = {
        query: form.get("query"), locations: selectedLocations, skills: splitList(form.get("skills")),
        workplaceTypes: form.getAll("workplaceTypes"), employmentTypes: form.getAll("employmentTypes"),
        seniorityLevels: form.getAll("seniorityLevels"), accessMode: form.get("accessMode"),
        postedWithinDays: form.get("postedWithinDays") ? Number(form.get("postedWithinDays")) : null,
        maxResults: Number(form.get("maxResults")),
      };
      const response = await fetch("/api/job-searches", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      const body = await readResponse(response);
      if (!response.ok) throw new Error(!Array.isArray(body) && body.error ? body.error : "Could not start job search");
      setMessage("Search queued. Results will appear here while SerpAPI pages are processed.");
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not start job search"); }
    finally { setBusy(false); }
  }

  async function stop(id: string) {
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/job-searches/${id}/cancel`, { method: "POST" });
      const body = await readResponse(response);
      if (!response.ok) throw new Error(!Array.isArray(body) && body.error ? body.error : "Could not stop search");
      setMessage("The search was stopped. Already collected jobs were kept.");
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not stop search"); }
    finally { setBusy(false); }
  }

  return <div className="jobs-stack">
    <section className="panel job-launch" aria-labelledby="job-search-title">
      <div className="panel-heading"><div><h2 id="job-search-title">Build a focused search</h2><p>Your target counts only unique, previously unseen job links. The search expands across local, skill-specific, worldwide, and sponsorship queries.</p></div><span className="provider-mark">SERPAPI · GOOGLE JOBS</span></div>
      <form className="job-form" onSubmit={start}>
        <label className="job-query">Role or field<input name="query" required minLength={2} defaultValue="software engineer" placeholder="software engineer, data scientist, cybersecurity" /></label>
        <label>Maximum jobs<input name="maxResults" type="number" min="10" max="200" step="10" defaultValue="50" /></label>
        <LocationSelector selected={selectedLocations} onChange={setSelectedLocations} />
        <label className="job-wide">Required skills <span>(used for scoring)</span><input name="skills" defaultValue="JavaScript, TypeScript, React, Node.js" placeholder="Python, AWS, Docker" /></label>
        <FilterChecks legend="Workplace" name="workplaceTypes" values={["Remote", "Hybrid", "On-site"]} />
        <FilterChecks legend="Employment" name="employmentTypes" values={["Full-time", "Contract", "Internship"]} />
        <FilterChecks legend="Seniority" name="seniorityLevels" values={["Entry", "Junior", "Mid", "Senior"]} />
        <label>International access<select name="accessMode" defaultValue="PREFER"><option value="ANY">Show every access status</option><option value="PREFER">Prefer friendly; keep unknown</option><option value="REQUIRE">Require explicit friendly evidence</option></select></label>
        <label>Posted within<select name="postedWithinDays" defaultValue="30"><option value="">Any date</option><option value="1">24 hours</option><option value="7">7 days</option><option value="14">14 days</option><option value="30">30 days</option></select></label>
        <div className="job-submit"><button className="button" disabled={busy || hasActive}>{busy ? "Working…" : hasActive ? "A search is running" : "Search tech jobs"}</button><small>Filters are applied after collection when Google Jobs does not expose a reliable filter.</small></div>
      </form>
      {message && <p className="form-message" role="status">{message}</p>}{error && <p className="query-error" role="alert">{error}</p>}
    </section>

    <section className="job-history" aria-label="Job search history">
      {runs.length ? runs.map((run, index) => {
        const visible = run.results
          .filter((result) => resultMode === "all" || (resultMode === "matches" ? result.accepted : !result.accepted))
          .sort((left, right) => {
            if (run.accessMode === "PREFER") {
              const access = Number(right.job.accessStatus === "INTERNATIONAL_FRIENDLY") - Number(left.job.accessStatus === "INTERNATIONAL_FRIENDLY");
              if (access) return access;
            }
            return right.job.techScore - left.job.techScore || left.position - right.position;
          });
        return <article className="panel job-run" key={run.id}>
          <header className="job-run-header"><div><h2>{run.query}</h2><p>{formatDate.format(new Date(run.createdAt))} · {run.locations.length ? run.locations.join(" · ") : "Any location"}</p></div><div className="job-run-state"><span className={`badge ${run.status === "COMPLETED" ? "good" : run.status === "FAILED" ? "warn" : ""}`}>{label(run.status)}</span>{activeStatuses.has(run.status) && <button className="text-action danger-text" disabled={busy} onClick={() => void stop(run.id)}>Stop search</button>}</div></header>
          <dl className="job-metrics"><div><dt>Paid pages</dt><dd>{run.paidSearchCount}</dd></div><div><dt>Unique collected</dt><dd>{run.resultCount}</dd></div><div><dt>Tech matches</dt><dd>{run.matchedCount}</dd></div><div><dt>Rejected</dt><dd>{run.rejectedCount}</dd></div><div><dt>New jobs</dt><dd>{run.newJobCount}</dd></div></dl>
          {run.error && <p className="query-error">{run.error}</p>}
          {run.completionNote && <p className="job-run-note">{run.completionNote}</p>}
          <details className="job-results" open={index === 0}>
            <summary>Inspect jobs and filtering evidence</summary>
            <div className="job-result-toolbar" role="group" aria-label="Filter results">
              {(["matches", "all", "rejected"] as const).map((mode) => <button key={mode} type="button" className={resultMode === mode ? "result-filter active" : "result-filter"} onClick={() => setResultMode(mode)}>{label(mode)}</button>)}
              <span>{visible.length} shown</span>
            </div>
            <div className="job-list">
              {visible.map(({ job, ...result }) => <article className="job-row" key={result.id}>
                <div className="job-row-main"><div className="job-title-line"><h3>{job.title}</h3><span className={result.accepted ? "badge good" : "badge warn"}>{result.accepted ? "Match" : "Rejected"}</span></div><p className="job-company">{job.company} · {job.location || "Location not stated"}</p><p className="job-facts">{[job.workplaceType, job.employmentType, job.seniorityLevel, job.experienceRequired, job.postedAtLabel, job.source ? `via ${job.source}` : null].filter(Boolean).join(" · ") || "No structured job facts supplied"}</p>{job.matchedSkills.length > 0 && <p className="job-skills">Matched: {job.matchedSkills.join(", ")}</p>}</div>
                <div className="job-access"><strong>{label(job.accessStatus)}</strong><span>{job.accessReason}</span>{job.aiReviewed && <span className={job.aiMatch ? "ai-review-match" : "ai-review-note"}>AI double-check: {job.aiReviewReason || (job.aiMatch ? "matched" : "not matched")}</span>}{result.rejectionReason && <span className="rejection-copy">{result.rejectionReason}</span>}</div>
                <div className="job-row-actions">{job.applyUrl ? <a className="button" href={job.applyUrl} target="_blank" rel="noreferrer">Open application</a> : <span className="muted-action">No application link</span>}{job.shareUrl && job.shareUrl !== job.applyUrl && <a className="text-action" href={job.shareUrl} target="_blank" rel="noreferrer">View Google listing</a>}</div>
              </article>)}
              {!visible.length && <div className="empty">No jobs in this view.</div>}
            </div>
          </details>
        </article>;
      }) : <div className="empty">No job searches yet. Start with a role, then refine by skills and international access.</div>}
    </section>
  </div>;
}
