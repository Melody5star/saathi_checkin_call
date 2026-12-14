// Daily check-in scheduler: every minute, call any parent whose local call_time is now
// and who hasn't had a call today. Runs in-process (ENABLE_SCHEDULER=true) or via POST /api/cron/run-due.
import { db } from './db.js';
import { startScheduledCall } from './calls.js';

function localParts(tz) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` };
}

export async function runDue() {
  const parents = (await db.listParents()).filter((p) => !p.is_demo && p.call_time && p.consent_recorded_at);
  const started = [];
  for (const p of parents) {
    const tz = p.timezone || 'America/New_York';
    const { hm } = localParts(tz);
    if (String(p.call_time).slice(0, 5) !== hm) continue;
    const since = new Date(Date.now() - 20 * 3600 * 1000).toISOString();
    if ((await db.callsToday(p.id, since)).length) continue;
    try { started.push(await startScheduledCall(p)); } catch (e) { console.error('[scheduler]', p.id, e.message); }
  }
  return started;
}

export function startScheduler() {
  setInterval(() => runDue().catch((e) => console.error('[scheduler]', e.message)), 60 * 1000);
}
