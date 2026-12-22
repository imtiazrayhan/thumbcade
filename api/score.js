// The daily job, as a private Vercel Schedules function. It has no public URL:
// only the scheduler can run it. vercel.json sets the time.
import { handleSchedule } from '@vercel/schedules';
import { runDailyJob } from './_lib/job.js';

export const POST = handleSchedule(async (run) => {
  const report = await runDailyJob();
  if (!report) {
    console.log(`${run.name}: no store is connected, so there is nothing to score.`);
    return;
  }
  // The report goes to the function log too, where it is easy to read.
  console.log(JSON.stringify({ job: run.name, scheduledAt: run.scheduledAt, ...report }));
});
