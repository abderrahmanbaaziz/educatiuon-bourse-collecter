import { z } from "zod";
import { config, hasTelegramProvider, hasTelegramWebhook } from "@/lib/config";

const responseSchema = z.object({ ok:z.boolean(), result:z.object({ message_id:z.number() }).optional(), description:z.string().optional(), parameters:z.object({ retry_after:z.number().optional() }).optional() });
export const telegramUpdateSchema = z.object({
  update_id: z.number().int(),
  message: z.object({
    text: z.string().optional(),
    chat: z.object({ id: z.union([z.number(), z.string()]) }),
  }).optional(),
});
const updatesResponseSchema = z.object({
  ok: z.boolean(),
  result: z.array(telegramUpdateSchema).default([]),
  description: z.string().optional(),
  parameters: z.object({ retry_after: z.number().int().positive().optional() }).optional(),
});

export function escapeTelegramHtml(value:string) { return value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"); }
function escapeTelegramAttribute(value:string) { return escapeTelegramHtml(value).replace(/"/g,"&quot;"); }

export function formatScholarshipMessage(scholarship:{title:string;provider:string|null;institution:string|null;hostCountry:string|null;degreeLevels:string[];fundingCategory:string;deadline:Date|null;eligibleNationalities:string[];applicationUrl:string|null;sourceUrl:string;algeriaEligibility?:string}) {
  const lines=[`<b>New verified scholarship</b>`,``,`<b>${escapeTelegramHtml(scholarship.title)}</b>`];
  if(scholarship.provider||scholarship.institution)lines.push(escapeTelegramHtml(scholarship.provider??scholarship.institution!));
  if(scholarship.hostCountry)lines.push(`Host country: ${escapeTelegramHtml(scholarship.hostCountry)}`);
  if(scholarship.degreeLevels.length)lines.push(`Degree: ${escapeTelegramHtml(scholarship.degreeLevels.join(", "))}`);
  lines.push(`Funding: ${escapeTelegramHtml(scholarship.fundingCategory.toLowerCase())}`);
  if(scholarship.deadline)lines.push(`Deadline: ${scholarship.deadline.toISOString().slice(0,10)}`);
  if(scholarship.eligibleNationalities.length)lines.push(`Eligibility listed: ${escapeTelegramHtml(scholarship.eligibleNationalities.slice(0,8).join(", "))}`);
  if(scholarship.algeriaEligibility==="CONFIRMED")lines.push("Algeria eligibility: confirmed from page evidence");
  let link=scholarship.sourceUrl;try{const candidate=new URL(scholarship.applicationUrl??scholarship.sourceUrl);if(["http:","https:"].includes(candidate.protocol))link=candidate.toString()}catch{/* retain the crawler-validated source URL */}lines.push(``,`<a href="${escapeTelegramAttribute(link)}">Official details / application</a>`);
  return lines.join("\n").slice(0,4096);
}

export function formatCandidateMessage(scholarship:{title:string;provider:string|null;institution:string|null;hostCountry:string|null;degreeLevels:string[];fundingCategory:string;deadline:Date|null;eligibleNationalities:string[];applicationUrl:string|null;sourceUrl:string;algeriaEligibility?:string}) {
  return formatScholarshipMessage(scholarship).replace("<b>New verified scholarship</b>", "<b>New scholarship candidate</b>\nNeeds dashboard review");
}

export function formatCrawlFailureMessage(job:{id:string;rootUrl:string;error:string|null;source:{providerName:string}|null}) {
  return [`<b>Crawler failure</b>`,`Source: ${escapeTelegramHtml(job.source?.providerName??job.rootUrl)}`,`Job: <code>${escapeTelegramHtml(job.id)}</code>`,`Error: ${escapeTelegramHtml(job.error??"Unknown error")}`].join("\n").slice(0,4096);
}

export function formatJobMatchMessage(job:{title:string;company:string;location:string|null;description:string|null;applyUrl:string|null;workplaceType:string|null;employmentType:string|null;seniorityLevel:string|null;experienceRequired:string|null;postedAtLabel:string|null;matchedSkills:string[];aiReviewed:boolean;aiReviewReason:string|null}) {
  const lines=["<b>New tech job match</b>","",`<b>${escapeTelegramHtml(job.title)}</b>`,escapeTelegramHtml(job.company)];
  lines.push(`Location: ${escapeTelegramHtml(job.location??"Not stated")}`);
  lines.push(`Workplace: ${escapeTelegramHtml(job.workplaceType??"Not stated")}`);
  lines.push(`Employment: ${escapeTelegramHtml(job.employmentType??"Not stated")}`);
  lines.push(`Experience level: ${escapeTelegramHtml(job.seniorityLevel??"Not stated")}`);
  lines.push(`Experience required: ${escapeTelegramHtml(job.experienceRequired??"Not stated")}`);
  lines.push(`Posted: ${escapeTelegramHtml(job.postedAtLabel??"Not stated")}`);
  if(job.matchedSkills.length)lines.push(`Skills: ${escapeTelegramHtml(job.matchedSkills.slice(0,12).join(", "))}`);
  if(job.description){const summary=job.description.replace(/\s+/g," ").trim().slice(0,700);lines.push("",`<b>Description</b>`,escapeTelegramHtml(summary)+(job.description.length>summary.length?"…":""));}
  if(job.aiReviewed&&job.aiReviewReason)lines.push("",`AI location check: ${escapeTelegramHtml(job.aiReviewReason)}`);
  let link=job.applyUrl!;try{const candidate=new URL(link);if(!["http:","https:"].includes(candidate.protocol))throw new Error("Unsupported URL");link=candidate.toString()}catch{return lines.join("\n").slice(0,4096)}
  lines.push("",`<a href="${escapeTelegramAttribute(link)}">Open direct application</a>`);
  return lines.join("\n").slice(0,4096);
}

export async function sendTelegramMessage(text:string) {
  if(!hasTelegramProvider)throw new Error("Telegram bot token and chat ID are not configured");
  const response=await fetch(`https://api.telegram.org/bot${config.TELEGRAM_BOT_TOKEN}/sendMessage`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chat_id:config.TELEGRAM_CHAT_ID,text,parse_mode:"HTML",link_preview_options:{is_disabled:true},...(config.TELEGRAM_MESSAGE_THREAD_ID?{message_thread_id:config.TELEGRAM_MESSAGE_THREAD_ID}:{})}),signal:AbortSignal.timeout(15000)});
  const payload=responseSchema.parse(await response.json());
  if(!response.ok||!payload.ok||!payload.result)throw new Error(payload.description??`Telegram returned HTTP ${response.status}`);
  return String(payload.result.message_id);
}

export async function getTelegramUpdates(offset: number) {
  if(!hasTelegramProvider) return { updates: [], retryAfterSeconds: 0 };
  const params = new URLSearchParams({ offset: String(offset), limit: "20", timeout: "45", allowed_updates: JSON.stringify(["message"]) });
  const response = await fetch(`https://api.telegram.org/bot${config.TELEGRAM_BOT_TOKEN}/getUpdates?${params}`, { signal: AbortSignal.timeout(55_000) });
  const payload = updatesResponseSchema.parse(await response.json());
  if(response.status === 429 && payload.parameters?.retry_after) return { updates: [], retryAfterSeconds: payload.parameters.retry_after };
  if(!response.ok || !payload.ok) throw new Error(payload.description ?? `Telegram returned HTTP ${response.status}`);
  return { updates: payload.result, retryAfterSeconds: 0 };
}

export async function ensureTelegramWebhook() {
  if (!hasTelegramWebhook) return null;
  const response = await fetch(`https://api.telegram.org/bot${config.TELEGRAM_BOT_TOKEN}/setWebhook`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      url: `https://${config.APP_DOMAIN}/api/telegram/webhook`,
      secret_token: config.TELEGRAM_WEBHOOK_SECRET,
      allowed_updates: ["message"],
      drop_pending_updates: false,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const payload = z.object({ ok: z.boolean(), description: z.string().optional() }).parse(await response.json());
  if (!response.ok || !payload.ok) throw new Error(payload.description ?? `Telegram returned HTTP ${response.status}`);
  return true;
}
