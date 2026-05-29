import { Queue } from "bullmq";
import { connection } from "./redis";

export const whatsappQueue = new Queue("whatsapp-queue", { connection });
export const emailQueue = new Queue("email-queue", { connection });
export const executionerQueue = new Queue("executioner-queue", { connection });

/**
 * Schedules "The 24h Executioner".
 * Runs every hour to find OPEN cases older than 24h without payment.
 */
export async function setupExecutionerCron() {
  await executionerQueue.add(
    "execute-stale-cases",
    {},
    {
      repeat: {
        pattern: "0 * * * *",
      },
      jobId: "executioner-cron",
    }
  );
}
