// Simple in-memory limits so a public "Call me" page can't run up the Twilio bill.
const perNumber = new Map(); // phone -> [timestamps]
const perIp = new Map();
let globalHits = [];

function prune(list, windowMs) { const cut = Date.now() - windowMs; return list.filter((t) => t > cut); }

export function checkLimits({ phone, ip, perNumberPerDay, globalPerHour }) {
  const day = 24 * 3600 * 1000, hour = 3600 * 1000;
  const n = prune(perNumber.get(phone) || [], day);
  const i = prune(perIp.get(ip) || [], hour);
  globalHits = prune(globalHits, hour);
  if (n.length >= perNumberPerDay) return { ok: false, reason: `This number has had ${perNumberPerDay} demo calls today. Please try again tomorrow.` };
  if (i.length >= 10) return { ok: false, reason: 'Too many requests from this connection. Please wait a little.' };
  if (globalHits.length >= globalPerHour) return { ok: false, reason: 'Saathi is very busy right now. Please try again in a few minutes.' };
  n.push(Date.now()); i.push(Date.now()); globalHits.push(Date.now());
  perNumber.set(phone, n); perIp.set(ip, i);
  return { ok: true };
}
