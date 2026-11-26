import { CronJob } from "cron";

const PING_URL = process.env.RENDER_EXTERNAL_URL ? `${process.env.RENDER_EXTERNAL_URL}/api/v1/healthz` : null;

const job = new CronJob(
  "*/14 * * * *",
  async () => {
    if (!PING_URL) return;
    try {
      const res = await fetch(PING_URL, { signal: AbortSignal.timeout(20000) });
      if (res.ok) console.log("Ping OK");
      else console.log("Ping failed", res.status);
    } catch (e) {
      console.error("Ping error", e.message);
    }
  },
  null,
  false,
  "Asia/Ho_Chi_Minh",
);

export default job;