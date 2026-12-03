import { describe, expect, it } from "vitest";
import { generateAggressiveQueries } from "@/domain/aggressive/query-generator";

describe("aggressive query generation", () => {
  it("creates the requested number of simple, unique, multilingual searches", () => {
    const queries = generateAggressiveQueries("computer science", 1000);
    expect(queries).toHaveLength(1000);
    expect(new Set(queries.map((item) => item.query.toLowerCase())).size).toBe(1000);
    expect(new Set(queries.map((item) => item.language))).toEqual(new Set(["en", "fr", "ar"]));
    expect(queries.every((item) => !/[()"]|\bOR\b|site:/i.test(item.query))).toBe(true);
  });

  it("keeps Algeria prominent without forcing it into every search", () => {
    const queries = generateAggressiveQueries("renewable energy", 120);
    const focused = queries.filter((item) => /alger|algér|الجزائر/i.test(item.query));
    expect(focused.length).toBeGreaterThan(0);
    expect(focused.length).toBeLessThan(queries.length);
  });
});
