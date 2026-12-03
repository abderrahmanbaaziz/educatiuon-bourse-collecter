export type GeneratedAggressiveQuery = { query: string; language: "en" | "fr" | "ar" };

const englishOpeners = ["scholarship", "fully funded scholarship", "student grant", "fellowship", "internship for students", "international student funding"];
const frenchOpeners = ["bourse d'études", "bourse universitaire", "bourse entièrement financée", "aide financière étudiant", "stage étudiant", "appel à candidatures étudiants"];
const arabicOpeners = ["منحة دراسية", "منحة ممولة بالكامل", "تمويل الدراسة للطلاب", "زمالة دراسية", "تدريب للطلاب"];
const englishAudience = ["", "for Algerian students", "Algeria", "for international students", "for students from North Africa"];
const frenchAudience = ["", "pour étudiants algériens", "Algérie", "pour étudiants internationaux", "pour étudiants d'Afrique du Nord"];
const arabicAudience = ["", "للطلاب الجزائريين", "الجزائر", "للطلاب الدوليين", "لطلاب شمال أفريقيا"];
const levels = ["", "bachelor", "undergraduate", "master", "phd", "doctoral"];
const frenchLevels = ["", "licence", "master", "doctorat"];
const arabicLevels = ["", "ليسانس", "ماستر", "دكتوراه"];
const tails = ["", "applications open", "apply", "2027", "2026 2027"];
const frenchTails = ["", "candidature ouverte", "postuler", "2027", "2026 2027"];
const arabicTails = ["", "التسجيل مفتوح", "التقديم", "2027", "2026 2027"];

function subjects(request: string) {
  const clean = request.replace(/["'()|]/g, " ").replace(/\s+/g, " ").trim();
  const values = [clean];
  if (/computer|informatique|software|data|cyber/i.test(clean)) values.push("computer science", "information technology", "software engineering", "data science", "cybersecurity", "informatique", "علوم الحاسوب");
  return [...new Set(values.filter(Boolean))];
}

function addCartesian(target: Map<string, GeneratedAggressiveQuery>, limit: number, language: GeneratedAggressiveQuery["language"], openers: string[], topics: string[], audiences: string[], degrees: string[], endings: string[]) {
  for (const opener of openers) for (const topic of topics) for (const audience of audiences) for (const degree of degrees) for (const ending of endings) {
    const query = [opener, topic, degree, audience, ending].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
    if (!target.has(query.toLowerCase())) target.set(query.toLowerCase(), { query, language });
    if (target.size >= limit) return;
  }
}

export function generateAggressiveQueries(request: string, requestedCount: number): GeneratedAggressiveQuery[] {
  const limit = Math.min(1000, Math.max(10, requestedCount));
  const topicList = subjects(request);
  const englishTopics = topicList.filter((value) => !/[\u0600-\u06ff]/.test(value) && value !== "informatique");
  const frenchTopics = [...new Set([request, ...(topicList.includes("informatique") ? ["informatique", "science des données", "génie logiciel", "cybersécurité"] : [])])];
  const arabicTopics = [...new Set([...(topicList.filter((value) => /[\u0600-\u06ff]/.test(value))), ...(topicList.some((value) => /computer|informatique/i.test(value)) ? ["علوم الحاسوب", "تكنولوجيا المعلومات", "هندسة البرمجيات"] : [])])];
  const perLanguage = Math.ceil(limit / 3);
  const buckets = [new Map<string, GeneratedAggressiveQuery>(), new Map<string, GeneratedAggressiveQuery>(), new Map<string, GeneratedAggressiveQuery>()];
  addCartesian(buckets[0], perLanguage, "en", englishOpeners, englishTopics, englishAudience, levels, tails);
  addCartesian(buckets[1], perLanguage, "fr", frenchOpeners, frenchTopics, frenchAudience, frenchLevels, frenchTails);
  addCartesian(buckets[2], perLanguage, "ar", arabicOpeners, arabicTopics.length ? arabicTopics : [request], arabicAudience, arabicLevels, arabicTails);
  const rows = buckets.map((bucket) => [...bucket.values()]);
  const output: GeneratedAggressiveQuery[] = [];
  for (let index = 0; output.length < limit; index++) {
    let added = false;
    for (const row of rows) if (row[index] && output.length < limit) { output.push(row[index]); added = true; }
    if (!added) break;
  }
  return output;
}
