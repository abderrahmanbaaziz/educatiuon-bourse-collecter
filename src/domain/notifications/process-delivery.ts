import { db } from "@/lib/db";
import { config } from "@/lib/config";
import { escapeTelegramHtml, formatCandidateMessage, formatCrawlFailureMessage, formatJobMatchMessage, formatScholarshipMessage, sendTelegramMessage } from "./telegram";

export async function processNotificationDelivery(deliveryId:string){
  const delivery=await db.notificationDelivery.findUnique({where:{id:deliveryId}});if(!delivery||delivery.status==="SENT"||delivery.status==="SKIPPED")return;
  await db.notificationDelivery.update({where:{id:deliveryId},data:{attempts:{increment:1},error:null}});
  try{
    let message:string;
    if(delivery.eventType==="SCHOLARSHIP_VERIFIED"){const scholarship=await db.scholarship.findUnique({where:{id:delivery.entityId}});if(!scholarship)throw new Error("Scholarship no longer exists");if(scholarship.algeriaEligibility!=="CONFIRMED"||scholarship.opportunityType!=="SCHOLARSHIP"||scholarship.applicationStatus!=="OPEN"||!scholarship.directApplicationVerified||!scholarship.applicationUrl){await db.notificationDelivery.update({where:{id:deliveryId},data:{status:"SKIPPED",error:"Strict Algeria/actionability gate was not satisfied"}});return}message=formatScholarshipMessage(scholarship)}
    else if(delivery.eventType==="SCHOLARSHIP_CANDIDATE"){const scholarship=await db.scholarship.findUnique({where:{id:delivery.entityId}});if(!scholarship)throw new Error("Scholarship no longer exists");if(scholarship.status==="REJECTED"||scholarship.algeriaEligibility!=="CONFIRMED"||scholarship.opportunityType!=="SCHOLARSHIP"||scholarship.applicationStatus!=="OPEN"||!scholarship.directApplicationVerified||!scholarship.applicationUrl){await db.notificationDelivery.update({where:{id:deliveryId},data:{status:"SKIPPED",error:"Strict Algeria/actionability gate was not satisfied"}});return}message=formatCandidateMessage(scholarship)}
    else if(delivery.eventType==="CRAWL_FAILED"){const job=await db.crawlJob.findUnique({where:{id:delivery.entityId},include:{source:{select:{providerName:true}}}});if(!job)throw new Error("Crawl job no longer exists");message=formatCrawlFailureMessage(job)}
    else if(delivery.eventType==="AGGRESSIVE_READY"){const discovery=await db.aggressiveDiscovery.findUnique({where:{id:delivery.entityId}});if(!discovery)throw new Error("Discovery no longer exists");message=["<b>Aggressive discovery is ready for review</b>",`Request: ${escapeTelegramHtml(discovery.request)}`,`Queries: ${discovery.executedQueryCount} (${discovery.failedQueryCount} failed)`,`Unique URLs: ${discovery.uniqueUrlCount}`,`Websites: ${discovery.uniqueDomainCount}`,"AI has not run. Open the Aggressive scrape page to approve final AI validation.",`https://${config.APP_DOMAIN}/aggressive-scrape`].join("\n")}
    else if(delivery.eventType==="JOB_MATCH"){const job=await db.jobOpportunity.findUnique({where:{id:delivery.entityId}});if(!job)throw new Error("Job no longer exists");if(!job.applyUrl){await db.notificationDelivery.update({where:{id:deliveryId},data:{status:"SKIPPED",error:"No direct application URL"}});return}message=formatJobMatchMessage(job)}
    else if(delivery.eventType==="TEST")message="<b>Bourse Collector connected</b>\nTelegram notifications are configured correctly.";
    else{await db.notificationDelivery.update({where:{id:deliveryId},data:{status:"SKIPPED",error:"Unsupported notification event"}});return}
    const externalMessageId=await sendTelegramMessage(message);await db.notificationDelivery.update({where:{id:deliveryId},data:{status:"SENT",externalMessageId,sentAt:new Date(),error:null}});
  }catch(error){await db.notificationDelivery.update({where:{id:deliveryId},data:{status:"FAILED",error:error instanceof Error?error.message:String(error)}});throw error}
}
