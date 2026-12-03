import { cityMapping } from "city-timezones";
import { countries } from "countries-list";

type CountryCode = keyof typeof countries;

export type CountryOption = { code: string; name: string; nativeName: string };

function normalizeLocation(value: string | null | undefined) {
  return (value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("en-US")
    .replace(/[^a-z0-9\p{L}]+/gu, " ")
    .trim();
}

export const countryOptions: CountryOption[] = Object.entries(countries)
  .map(([code, country]) => ({ code, name: country.name, nativeName: country.native }))
  .sort((left, right) => left.name.localeCompare(right.name));

const countryCodesByName = new Map<string, string>();
for (const [code, country] of Object.entries(countries)) {
  for (const name of [country.name, country.native, code]) {
    const normalized = normalizeLocation(name);
    if (normalized) countryCodesByName.set(normalized, code);
  }
}

const explicitAliases: Record<string, string> = {
  algerie: "DZ", algerian: "DZ", algiers: "DZ", alger: "DZ",
  usa: "US", "u s a": "US", "united states of america": "US", america: "US",
  uk: "GB", "u k": "GB", britain: "GB", "great britain": "GB",
  uae: "AE", "u a e": "AE", emirates: "AE",
};
for (const [alias, code] of Object.entries(explicitAliases)) countryCodesByName.set(alias, code);

const geographicCodes = new Map<string, Set<string>>();
function addGeographicName(name: string | null | undefined, code: string) {
  const key = normalizeLocation(name);
  if (!key || key.length < 2) return;
  const matches = geographicCodes.get(key) ?? new Set<string>();
  matches.add(code);
  geographicCodes.set(key, matches);
}

for (const city of cityMapping) {
  addGeographicName(city.city, city.iso2);
  addGeographicName(city.city_ascii, city.iso2);
  addGeographicName(city.province, city.iso2);
  addGeographicName(city.country, city.iso2);
}
for (const [name, code] of countryCodesByName) addGeographicName(name, code);

export function resolveRequestedCountryCodes(locations: string[]) {
  return new Set(locations.map((location) => countryCodesByName.get(normalizeLocation(location))).filter((code): code is string => Boolean(code)));
}

export function resolveListingCountryCodes(location: string | null | undefined) {
  const normalized = normalizeLocation(location);
  const codes = new Set<string>();
  if (!normalized) return codes;
  const candidates = new Set([
    normalized,
    ...(location ?? "").split(/\s*(?:,|\/|\|| - )\s*/).map((part) => normalizeLocation(part)),
  ]);
  for (const candidate of candidates) {
    const countryCode = countryCodesByName.get(candidate);
    if (countryCode) codes.add(countryCode);
    for (const code of geographicCodes.get(candidate) ?? []) codes.add(code);
  }
  return codes;
}

export function countryNameForCode(code: string) {
  return countries[code as CountryCode]?.name ?? code;
}

