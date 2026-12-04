import { describe, expect, it } from "vitest";
import { buildJobSearchLanes, canonicalJobUrl, chooseApplyUrl, classifyJobAccess, evaluateJobLocation, hasRemoteWorkEvidence, isEmptyGoogleJobsError, isRetryableJobSearchError, postedAgeDays, scoreTechnicalJob, textMatchesFacet } from "../src/domain/jobs/matching";

describe("job matching", () => {
  it("scores a technical title and requested skills", () => {
    const result = scoreTechnicalJob({ title: "Senior Backend Engineer", description: "Build Node.js services with TypeScript", requestedSkills: ["Node.js", "TypeScript"] });
    expect(result.isTechnical).toBe(true);
    expect(result.matchedSkills).toEqual(expect.arrayContaining(["backend", "node.js", "typescript"]));
  });

  it("rejects obvious non-technical noise", () => {
    expect(scoreTechnicalJob({ title: "Sales Account Executive", description: "Sell software subscriptions" }).isTechnical).toBe(false);
  });

  it("does not claim eligibility without evidence", () => {
    expect(classifyJobAccess("Join our engineering team", "Paris, France").status).toBe("UNKNOWN");
    expect(classifyJobAccess("Visa sponsorship is available", "Berlin")).toMatchObject({ status: "INTERNATIONAL_FRIENDLY", visaSponsorship: true });
    expect(classifyJobAccess("Applicants must be authorized to work; no sponsorship", "New York").status).toBe("RESTRICTED");
  });

  it("recognizes worldwide remote evidence without treating every remote role as global", () => {
    expect(classifyJobAccess(null, "Anywhere", { title: "Backend Software Engineer (Rust, Fully Remote)", workplaceType: "work from home" })).toMatchObject({ status: "INTERNATIONAL_FRIENDLY" });
    expect(classifyJobAccess("Work from anywhere in the world", null, { title: "Remote Platform Engineer" })).toMatchObject({ status: "INTERNATIONAL_FRIENDLY" });
    expect(classifyJobAccess("This is a fully remote position", "United States", { title: "Remote Software Engineer" })).toMatchObject({ status: "UNKNOWN" });
    expect(classifyJobAccess("Remote, but candidates must be based in the United States", "Anywhere", { title: "Remote Software Engineer" })).toMatchObject({ status: "RESTRICTED" });
    expect(classifyJobAccess("International applicants are not eligible", "Anywhere", { title: "Remote Software Engineer" })).toMatchObject({ status: "RESTRICTED" });
    expect(hasRemoteWorkEvidence("Backend Engineer", "Telecommuting is available")).toBe(true);
    expect(hasRemoteWorkEvidence("Backend Engineer", "On-site in Algiers")).toBe(false);
  });

  it("prefers a company application page over an aggregator", () => {
    expect(chooseApplyUrl([
      { title: "LinkedIn", link: "https://www.linkedin.com/jobs/view/123" },
      { title: "Company", link: "https://careers.example.com/jobs/123" },
    ])).toBe("https://careers.example.com/jobs/123");
  });

  it("normalizes relative posting ages", () => {
    expect(postedAgeDays("3 days ago")).toBe(3);
    expect(postedAgeDays("2 weeks ago")).toBe(14);
    expect(postedAgeDays("5 hours ago")).toBe(0);
  });

  it("treats selecting every facet option as no restriction", () => {
    expect(textMatchesFacet(null, ["Remote", "Hybrid", "On-site"], ["Remote", "Hybrid", "On-site"])).toBe(true);
    expect(textMatchesFacet(null, ["Remote"], ["Remote", "Hybrid", "On-site"])).toBe(false);
    expect(textMatchesFacet("Remote", ["Remote"], ["Remote", "Hybrid", "On-site"])).toBe(true);
    expect(textMatchesFacet("work from home", ["Remote"], ["Remote", "Hybrid", "On-site"])).toBe(true);
    expect(textMatchesFacet("on site", ["On-site"], ["Remote", "Hybrid", "On-site"])).toBe(true);
  });

  it("recognizes a legitimate empty Google Jobs response", () => {
    expect(isEmptyGoogleJobsError("Google hasn't returned any results for this query.")).toBe(true);
    expect(isEmptyGoogleJobsError("Invalid API key")).toBe(false);
  });

  it("retries transient search transport failures only", () => {
    expect(isRetryableJobSearchError(new Error("The operation was aborted due to timeout"))).toBe(true);
    expect(isRetryableJobSearchError(new Error("SerpAPI Google Jobs returned HTTP 429"))).toBe(true);
    expect(isRetryableJobSearchError(new Error("Invalid API key"))).toBe(false);
  });

  it("enforces the requested country while retaining explicit worldwide roles", () => {
    expect(evaluateJobLocation({ requestedLocations: ["Algeria"], listingLocation: "Algiers, Algeria", title: "Software Engineer", accessStatus: "UNKNOWN" }).accepted).toBe(true);
    expect(evaluateJobLocation({ requestedLocations: ["Algeria"], listingLocation: "Algiers", title: "Full Stack Developer", accessStatus: "UNKNOWN" })).toMatchObject({ accepted: true, matchedCountries: ["Algeria"] });
    expect(evaluateJobLocation({ requestedLocations: ["Algeria"], listingLocation: "Oran", title: "Frontend Engineer", accessStatus: "UNKNOWN" }).accepted).toBe(true);
    expect(evaluateJobLocation({ requestedLocations: ["Algeria"], listingLocation: null, title: "Remote eligible in Bulgaria", accessStatus: "UNKNOWN" })).toMatchObject({ accepted: false });
    expect(evaluateJobLocation({ requestedLocations: ["Algeria"], listingLocation: "Berlin, Germany", title: "Backend Engineer", accessStatus: "INTERNATIONAL_FRIENDLY" }).accepted).toBe(true);
    expect(evaluateJobLocation({ requestedLocations: ["Algeria"], listingLocation: "Paris, France", title: "Frontend Engineer", accessStatus: "UNKNOWN" })).toMatchObject({ accepted: false });
  });

  it("canonicalizes application links before duplicate checks", () => {
    expect(canonicalJobUrl("https://www.example.com/jobs/42/?utm_source=linkedin#apply")).toBe("https://example.com/jobs/42");
    expect(canonicalJobUrl("not a URL")).toBeNull();
  });

  it("builds diverse local and international search lanes without duplicates", () => {
    const lanes = buildJobSearchLanes({
      query: "software engineer", locations: ["Algeria"], skills: ["TypeScript", "React"],
      workplaceTypes: [], employmentTypes: [], seniorityLevels: [],
    });
    expect(lanes).toEqual(expect.arrayContaining([
      { query: "software engineer", location: "Algeria" },
      { query: "software engineer TypeScript", location: "Algeria" },
      { query: "software engineer remote worldwide", location: undefined },
      { query: "software engineer visa sponsorship", location: undefined },
    ]));
    expect(new Set(lanes.map((lane) => `${lane.query}|${lane.location ?? ""}`)).size).toBe(lanes.length);
  });
});
