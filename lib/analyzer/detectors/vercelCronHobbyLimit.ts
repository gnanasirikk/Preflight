// vercel-cron-hobby-limit: a cron in vercel.json that runs more than once a day. The Hobby plan
// rejects the deployment ("Hobby accounts are limited to daily cron jobs"). Pro plans allow it.
import { ProjectContext } from "../context";
import { Finding } from "../types";

// More than once a day unless both the minute and the hour field are a single number.
function runsMoreThanDaily(schedule: string): boolean {
  const fields = schedule.trim().split(/\s+/);
  if (fields.length < 5) return false;
  const [minute, hour] = fields;
  return !/^\d+$/.test(minute) || !/^\d+$/.test(hour);
}

export function detectVercelCronHobbyLimit(ctx: ProjectContext): Finding[] {
  if (!ctx.has("vercel.json")) return [];
  const text = ctx.read("vercel.json") ?? "";
  const cfg = ctx.readJson<{ crons?: { path?: string; schedule?: string }[] }>("vercel.json");
  const findings: Finding[] = [];
  for (const cron of cfg?.crons ?? []) {
    if (typeof cron?.schedule !== "string" || !runsMoreThanDaily(cron.schedule)) continue;
    const idx = text.indexOf(cron.schedule);
    findings.push({
      patternId: "vercel-cron-hobby-limit",
      filePath: "vercel.json",
      lineNumber: idx >= 0 ? text.slice(0, idx).split("\n").length : 1,
      severity: "HIGH", // the deploy is rejected on Hobby, the plan most projects start on
      title: `Cron "${cron.schedule}" runs more than once a day`,
      description: `vercel.json schedules ${cron.path ?? "a cron job"} with "${cron.schedule}", which runs more than once a day. On Vercel's Hobby plan cron jobs may run at most once a day, so the deployment is rejected with "Hobby accounts are limited to daily cron jobs". Change it to a daily schedule (for example "0 0 * * *"), use a plan that allows more frequent crons, or use an external scheduler.`,
    });
  }
  return findings;
}
