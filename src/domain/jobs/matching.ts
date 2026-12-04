import { countryNameForCode, resolveListingCountryCodes, resolveRequestedCountryCodes } from "./locations";

const technicalTerms = [
  "software", "developer", "engineer", "engineering", "frontend", "front-end", "backend", "back-end",
  "full stack", "full-stack", "devops", "sre", "cloud", "data scientist", "data engineer", "data analyst",
  "machine learning", "artificial intelligence", "cybersecurity", "security engineer", "qa engineer",
  "test automation", "mobile developer", "ios", "android", "web developer", "database", "systems administrator",
  "network engineer", "product engineer", "solutions architect", "technical support", "it support", "computer science",
];

const aggregatorHosts = ["linkedin.com", "indeed.com", "glassdoor.com", "ziprecruiter.com", "talent.com", "jooble.org", "google.com"];

export type JobAccess = { status: "INTERNATIONAL_FRIENDLY" | "RESTRICTED" | "UNKNOWN"; reason: string; visaSponsorship: boolean | null };
export type JobLocationDecision = { accepted: boolean; reason: string; needsAiReview: boolean; matchedCountries: string[] };
export type JobSearchLane = { query: string; location?: string };

function normalized(value: string | null | undefined) {
  return (value ?? "").toLocaleLowerCase("en-US").replace(/\s+/g, " ");
}

export function canonicalJobUrl(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    url.hash = "";
    url.hostname = url.hostname.toLocaleLowerCase("en-US").replace(/^www\./, "");
    for (const key of [...url.searchParams.keys()]) {
      if (/^utm_/i.test(key) || /^(?:ref|refid|source|trk|trackingid|campaign|fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    url.pathname = url.pathname.replace(/\/+$/, "") || "/";
    return url.toString();
  } catch { return null; }
}

export function buildJobSearchLanes(input: {
  query: string;
  locations: string[];
  skills: string[];
  workplaceTypes: string[];
  employmentTypes: string[];
  seniorityLevels: string[];
}): JobSearchLane[] {
  const lanes: JobSearchLane[] = [];
  const keys = new Set<string>();
  const add = (query: string, location?: string) => {
    const cleanQuery = query.replace(/\s+/g, " ").trim();
    const cleanLocation = location?.trim() || undefined;
    const key = `${normalized(cleanQuery)}|${normalized(cleanLocation)}`;
    if (!cleanQuery || keys.has(key)) return;
    keys.add(key); lanes.push({ query: cleanQuery, location: cleanLocation });
  };
  const locations = input.locations.length ? input.locations : [undefined];
  const enriched = [input.query];
  if (input.skills.length) enriched.push(`(${input.skills.slice(0, 6).join(" OR ")})`);
  if (!hasEveryFacet(input.workplaceTypes, ["Remote", "Hybrid", "On-site"]) && input.workplaceTypes.some((value) => normalized(value) === "remote")) enriched.push("remote");
  if (input.employmentTypes.length === 1) enriched.push(input.employmentTypes[0]);
  if (input.seniorityLevels.length === 1) enriched.push(input.seniorityLevels[0]);
  for (const location of locations) add(input.query, location);
  for (const location of locations) add(enriched.join(" "), location);
  for (const skill of input.skills.slice(0, 4)) for (const location of locations) add(`${input.query} ${skill}`, location);
  add(`${input.query} remote worldwide`);
  add(`${input.query} international applicants`);
  add(`${input.query} visa sponsorship`);
  if (input.skills[0]) add(`${input.query} ${input.skills[0]} remote worldwide`);
  return lanes.slice(0, 24);
}

export function scoreTechnicalJob(input: { title: string; description?: string | null; requestedSkills?: string[] }) {
  const title = normalized(input.title);
  const description = normalized(input.description);
  const requested = (input.requestedSkills ?? []).map(normalized).filter(Boolean);
  const matched = new Set<string>();
  let score = 0;

  for (const term of technicalTerms) {
    if (title.includes(term)) { score += 4; matched.add(term); }
    else if (description.includes(term)) { score += 1; matched.add(term); }
  }
  for (const skill of requested) {
    if (title.includes(skill)) { score += 3; matched.add(skill); }
    else if (description.includes(skill)) { score += 2; matched.add(skill); }
  }

  const obviousNoise = /\b(sales|account executive|recruiter|human resources|warehouse|driver|cashier|nurse|teacher)\b/i.test(title);
  if (obviousNoise && score < 6) score = 0;
  return { score, matchedSkills: [...matched].slice(0, 20), isTechnical: score >= 4 };
}

export function classifyJobAccess(
  description: string | null | undefined,
  location: string | null | undefined,
  context: { title?: string | null; workplaceType?: string | null; extensions?: string[] } = {},
): JobAccess {
  const locationText = normalized(location);
  const text = [description, location, context.title, context.workplaceType, ...(context.extensions ?? [])].map(normalized).join(" ");
  const restricted = /no (?:visa )?sponsorship|unable to sponsor|cannot sponsor|must (?:already )?(?:be )?authorized to work|right to work (?:is )?required|citizenship (?:is )?required|citizens only|us persons only|international applicants? (?:are )?not (?:accepted|eligible)|no international applicants?/;
  const geographicallyRestricted = /(?:must|need to) (?:already )?(?:be )?(?:based|located|resident) in|(?:remote|work from home).{0,35}(?:only (?:in|within|from)|limited to|restricted to)/;
  const sponsored = /visa sponsorship (?:is )?(?:available|provided)|sponsor(?:ing|s)? (?:a )?(?:work )?visa|relocation (?:support|assistance) (?:is )?(?:available|provided)/;
  const worldwide = /worldwide remote|remote worldwide|work from anywhere|work anywhere|anywhere in the world|open (?:to candidates )?worldwide|international applicants? (?:are )?(?:welcome|accepted|eligible)|global(?:ly)? remote|remote across the (?:world|globe)|location independent/;
  const worldwideLocation = /^(?:(?:fully|100%|entirely) remote )?(?:anywhere|worldwide|global|any location|location independent)(?: remote)?$/.test(locationText);
  if (restricted.test(text)) return { status: "RESTRICTED", reason: "The listing requires existing work authorization or explicitly excludes international applicants.", visaSponsorship: false };
  if (geographicallyRestricted.test(text)) return { status: "RESTRICTED", reason: "The remote role is explicitly limited to a stated geographic area.", visaSponsorship: null };
  if (sponsored.test(text)) return { status: "INTERNATIONAL_FRIENDLY", reason: "The listing explicitly mentions visa sponsorship or relocation support.", visaSponsorship: true };
  if (worldwideLocation || worldwide.test(text)) return { status: "INTERNATIONAL_FRIENDLY", reason: "The listing explicitly describes the role as worldwide or open from anywhere.", visaSponsorship: null };
  return { status: "UNKNOWN", reason: "The listing does not clearly state international or visa eligibility.", visaSponsorship: null };
}

export function hasRemoteWorkEvidence(...values: Array<string | null | undefined>) {
  return /\bremote\b|work from home|home.?based|telecommut/i.test(values.map(normalized).join(" "));
}

export function jobRejectionReason(input: {
  isTechnical: boolean;
  location: JobLocationDecision;
  workplace?: string | null;
  employment?: string | null;
  seniority?: string | null;
  postedAgeDays?: number | null;
  access: JobAccess;
  filters: {
    workplaceTypes: string[];
    employmentTypes: string[];
    seniorityLevels: string[];
    postedWithinDays: number | null;
    accessMode: string;
  };
}) {
  if (!input.isTechnical) return "The title and description do not contain enough technical-role evidence.";
  if (!input.location.accepted) return input.location.reason;
  if (!textMatchesFacet(input.workplace, input.filters.workplaceTypes, ["Remote", "Hybrid", "On-site"])) return `Workplace type does not match: ${input.filters.workplaceTypes.join(", ")}.`;
  if (!textMatchesFacet(input.employment, input.filters.employmentTypes, ["Full-time", "Contract", "Internship"])) return `Employment type does not match: ${input.filters.employmentTypes.join(", ")}.`;
  if (!textMatchesFacet(input.seniority, input.filters.seniorityLevels, ["Entry", "Junior", "Mid", "Senior"])) return `Seniority does not match: ${input.filters.seniorityLevels.join(", ")}.`;
  if (input.filters.postedWithinDays && input.postedAgeDays !== null && input.postedAgeDays !== undefined && input.postedAgeDays > input.filters.postedWithinDays) return `Posted more than ${input.filters.postedWithinDays} days ago.`;
  if (input.filters.accessMode === "REQUIRE" && input.access.status !== "INTERNATIONAL_FRIENDLY") return input.access.status === "RESTRICTED" ? input.access.reason : "International or visa eligibility is not confirmed.";
  return null;
}

export function evaluateJobLocation(input: {
  requestedLocations: string[];
  listingLocation?: string | null;
  title?: string | null;
  accessStatus: JobAccess["status"];
}): JobLocationDecision {
  if (!input.requestedLocations.length) return { accepted: true, reason: "No location restriction was requested.", needsAiReview: false, matchedCountries: [] };
  const listing = normalized(`${input.listingLocation ?? ""} ${input.title ?? ""}`);
  const requestedCodes = resolveRequestedCountryCodes(input.requestedLocations);
  const listingCodes = resolveListingCountryCodes(input.listingLocation);
  const geographicMatches = [...listingCodes].filter((code) => requestedCodes.has(code));
  if (geographicMatches.length) {
    const names = geographicMatches.map(countryNameForCode);
    return { accepted: true, reason: `The listing location resolves to ${names.join(", ")}.`, needsAiReview: false, matchedCountries: names };
  }
  const matchesRequested = input.requestedLocations.some((location) => {
    const requested = normalized(location);
    if (!requested) return false;
    if (listing.includes(requested)) return true;
    return requested === "algeria" && listing.includes("algerian");
  });
  if (matchesRequested) return { accepted: true, reason: "The listing matches a requested location.", needsAiReview: false, matchedCountries: [] };
  if (input.accessStatus === "INTERNATIONAL_FRIENDLY") return { accepted: true, reason: "The listing explicitly accepts international or worldwide applicants.", needsAiReview: false, matchedCountries: [] };
  const requested = input.requestedLocations.join(", ");
  if (!normalized(input.listingLocation) || /not stated|unspecified|unknown/.test(normalized(input.listingLocation))) {
    return { accepted: false, reason: `Location is not confirmed for ${requested}, and international eligibility is not explicit.`, needsAiReview: true, matchedCountries: [] };
  }
  return { accepted: false, reason: `Listing location does not match ${requested}, and international eligibility is not explicit.`, needsAiReview: listingCodes.size === 0, matchedCountries: [] };
}

export function chooseApplyUrl(options: Array<{ title?: string; link: string }>, shareUrl?: string | null) {
  const ranked = options.map((option) => {
    try {
      const host = new URL(option.link).hostname.toLocaleLowerCase("en-US").replace(/^www\./, "");
      const aggregate = aggregatorHosts.some((candidate) => host === candidate || host.endsWith(`.${candidate}`));
      return { ...option, aggregate };
    } catch { return { ...option, aggregate: true }; }
  });
  return ranked.find((option) => !option.aggregate)?.link ?? ranked[0]?.link ?? shareUrl ?? null;
}

export function postedAgeDays(label: string | null | undefined): number | null {
  const value = normalized(label);
  if (!value) return null;
  if (/today|just posted|minute|hour/.test(value)) return 0;
  const match = value.match(/(\d+)\+?\s*(day|week|month)/);
  if (!match) return null;
  const amount = Number(match[1]);
  return match[2] === "day" ? amount : match[2] === "week" ? amount * 7 : amount * 30;
}

export function textMatchesAny(value: string | null | undefined, filters: string[]) {
  if (!filters.length) return true;
  const text = normalized(value);
  return filters.some((filter) => text.includes(normalized(filter)));
}

export function hasEveryFacet(filters: string[], completeSet: string[]) {
  const selected = new Set(filters.map(normalized));
  return completeSet.every((option) => selected.has(normalized(option)));
}

export function textMatchesFacet(value: string | null | undefined, filters: string[], completeSet: string[]) {
  if (!filters.length || hasEveryFacet(filters, completeSet)) return true;
  let text = normalized(value);
  if (completeSet.some((option) => normalized(option) === "remote") && /work from home|home.?based|telecommut/.test(text)) text += " remote";
  if (completeSet.some((option) => normalized(option) === "on-site") && /\bon ?site\b/.test(text)) text += " on-site";
  return filters.some((filter) => text.includes(normalized(filter)));
}

export function isEmptyGoogleJobsError(message: string | null | undefined) {
  return /(?:hasn['’]?t|has not) returned any results|no (?:job )?results/i.test(message ?? "");
}

export function isRetryableJobSearchError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /timeout|timed out|aborted|fetch failed|econnreset|socket hang up|http (?:408|429|5\d\d)/i.test(message);
}
