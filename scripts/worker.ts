import { setTimeout } from 'node:timers/promises';
import { aiConfig, polishPraise } from '../lib/ai.ts';
import { claimDrawJob, finishDrawJob } from '../lib/store.ts';

if (!aiConfig()) {
  console.error('请设置 KINDAY_AI_URL、KINDAY_AI_KEY 和 KINDAY_AI_MODEL');
  process.exit(1);
}

let running = true;
process.on('SIGTERM', () => { running = false; });
process.on('SIGINT', () => { running = false; });

while (running) {
  const job = claimDrawJob();
  if (!job) {
    await setTimeout(180);
    continue;
  }

  const time = Math.max(1, Math.min(job.deadline - Date.now() - 45, 3200));
  const result = await polishPraise(job.draw, time).catch(() => null);
  finishDrawJob(job, result);
}
