// Placing outbound check-in calls (judge page, scheduler and retries all come through here).
import { config } from './config.js';
import { db } from './db.js';
import { telephony } from './telephony/index.js';
import { emit } from './events.js';
import { getPersona } from './personas.js';

const E164 = /^\+[1-9]\d{7,14}$/;
const ALLOWED_PREFIXES = (process.env.ALLOWED_COUNTRY_PREFIXES || '+1').split(',').map((s) => s.trim()).filter(Boolean);

export function normalizePhone(raw) {
  if (!raw) return null;
  let p = String(raw).replace(/[\s().-]/g, '');
  if (/^\d{10}$/.test(p)) p = '+1' + p;          // US/Canada 10-digit
  if (/^1\d{10}$/.test(p)) p = '+' + p;
  return E164.test(p) ? p : null;
}

export function isAllowedDestination(phone) {
  return ALLOWED_PREFIXES.some((pre) => phone.startsWith(pre));
}

export function maskPhone(p) {
  return p ? p.slice(0, -4).replace(/\d/g, '•') + p.slice(-4) : '';
}

// Demo call: create or refresh the parent profile from a persona, then dial.
export async function startDemoCall({ phone, personaKey, familyPhone }) {
  const persona = getPersona(personaKey);
  const parent = await db.upsertParent({
    phone,
    ...persona.parent,
    family_phone: familyPhone || config.demo.defaultFamilyPhone || null,
    is_demo: true,
    consent_recorded_at: new Date().toISOString(),
  });
  await db.setMedications(parent.id, persona.medications);
  const call = await db.createCall({ parent_id: parent.id, persona: persona.key, status: 'queued' });
  return dial(call, parent);
}

// Browser demo call: same persona setup, but the visitor's browser connects through
// the Voice JavaScript SDK instead of Saathi dialling a phone.
export async function prepareBrowserCall({ personaKey, familyPhone }) {
  const persona = getPersona(personaKey);
  const parent = await db.upsertParent({
    phone: `browser-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    ...persona.parent,
    family_phone: familyPhone || config.demo.defaultFamilyPhone || null,
    is_demo: true,
    consent_recorded_at: new Date().toISOString(),
  });
  await db.setMedications(parent.id, persona.medications);
  return db.createCall({ parent_id: parent.id, persona: persona.key, status: 'ringing' });
}

export async function startScheduledCall(parent, attempt = 1) {
  const call = await db.createCall({ parent_id: parent.id, status: 'queued' });
  call.attempt = attempt;
  return dial(call, parent, attempt);
}

async function dial(call, parent, attempt = 1) {
  const q = `callId=${encodeURIComponent(call.id)}&attempt=${attempt}`;
  const { providerCallId } = await telephony.placeCall({
    to: parent.phone,
    answerUrl: `${config.publicUrl}/twiml/outbound?${q}`,
    statusUrl: `${config.publicUrl}/twilio/status?${q}`,
  });
  await db.updateCall(call.id, { call_sid: providerCallId, status: 'ringing' });
  emit(call.id, 'status', { status: 'ringing' });
  return { callId: call.id, callSid: providerCallId };
}

// Called when Twilio reports the call ended without a conversation.
export async function handleMissedCall(callId, reason, attempt) {
  const call = await db.getCall(callId);
  if (!call) return;
  const parent = await db.getParent(call.parent_id);
  await db.updateCall(callId, { status: reason, ended_at: new Date().toISOString() });
  emit(callId, 'status', { status: reason });
  if (!parent) return;
  if (!call.persona && attempt < 2) {
    // Real (scheduled) check-ins retry once after 10 minutes.
    setTimeout(() => startScheduledCall(parent, attempt + 1).catch((e) => console.error('[retry]', e.message)), 10 * 60 * 1000);
    return;
  }
  const body = `Saathi: ${parent.name} didn't answer today's check-in call${attempt > 1 ? ' (tried twice)' : ''}. You may want to give them a ring.`;
  const sms = await telephony.sendSms(parent.family_phone, body);
  emit(callId, 'summary', { summary: 'No answer.', sms: body, smsDelivered: sms.ok });
}
