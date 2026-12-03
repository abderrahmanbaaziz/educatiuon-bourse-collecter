const technicalTerms = [
  "software", "developer", "engineer", "engineering", "frontend", "front-end", "backend", "back-end",
  "full stack", "full-stack", "devops", "sre", "cloud", "data scientist", "data engineer", "data analyst",
  "machine learning", "artificial intelligence", "cybersecurity", "security engineer", "qa engineer",
  "test automation", "mobile developer", "ios", "android", "web developer", "database", "systems administrator",
  "network engineer", "product engineer", "solutions architect", "technical support", "it support", "computer science",
];

const aggregatorHosts = ["linkedin.com", "indeed.com", "glassdoor.com", "ziprecruiter.com", "talent.com", "jooble.org", "google.com"];

export type JobAccess = { status: "INTERNATIONAL_FRIENDLY" | "RESTRICTED" | "UNKNOWN"; reason: string; visaSponsorship: boolean | null };

function normalized(value: string | null | undefined) {
  return (value ?? "").toLocaleLowerCase("en-US").replace(/\s+/g, " ");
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

export function classifyJobAccess(description: string | null | undefined, location: string | null | undefined): JobAccess {
  const text = `${normalized(description)} ${normalized(location)}`;
  const restricted = /no (?:visa )?sponsorship|unable to sponsor|cannot sponsor|must (?:already )?(?:be )?authorized to work|right to work (?:is )?required|citizenship (?:is )?required|citizens only|us persons only/;
  const sponsored = /visa sponsorship (?:is )?(?:available|provided)|sponsor(?:ing|s)? (?:a )?(?:work )?visa|relocation (?:support|assistance) (?:is )?(?:available|provided)/;
  const worldwide = /worldwide remote|remote worldwide|work from anywhere|anywhere in the world|international applicants|global remote/;
  if (restricted.test(text)) return { status: "RESTRICTED", reason: "The listing requires existing work authorization or says sponsorship is unavailable.", visaSponsorship: false };
  if (sponsored.test(text)) return { status: "INTERNATIONAL_FRIENDLY", reason: "The listing explicitly mentions visa sponsorship or relocation support.", visaSponsorship: true };
  if (worldwide.test(text)) return { status: "INTERNATIONAL_FRIENDLY", reason: "The listing explicitly accepts worldwide or international applicants.", visaSponsorship: null };
  return { status: "UNKNOWN", reason: "The listing does not clearly state international or visa eligibility.", visaSponsorship: null };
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
  return textMatchesAny(value, filters);
}

export function isEmptyGoogleJobsError(message: string | null | undefined) {
  return /(?:hasn['’]?t|has not) returned any results|no (?:job )?results/i.test(message ?? "");
}
