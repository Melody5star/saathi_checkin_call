import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { config } from './config.js';
import { db } from './db.js';
import { telephony } from './telephony/index.js';
import { subscribe } from './events.js';
import { PERSONAS, getPersona } from './personas.js';
const { conversation: relayTwiml, voicemail: voicemailTwiml, handoff: handoffTwiml, whisper: whisperTwiml, dialDone: dialDoneTwiml, hangup: hangupTwiml } = telephony.responses;
import { startDemoCall, prepareBrowserCall, handleMissedCall, normalizePhone, isAllowedDestination, maskPhone } from './calls.js';
import { checkLimits } from './ratelimit.js';
import { runDue, startScheduler } from './scheduler.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.set('trust proxy', true);
app.use(express.urlencoded({ extended: false }));
app.use(express.json({ limit: '20kb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

const whispers = new Map(); // callId -> whisper text for the family member

function twilioOnly(req, res, next) {
  if (!telephony.validateRequest(req)) return res.status(403).send('Invalid Twilio signature');
  next();
}
const xml = (res, body) => res.type('text/xml').send(body);

app.get('/health', (_req, res) => res.json({ ok: true, store: db.kind, model: config.anthropicModel, inboundNumber: config.twilio.fromNumber || null, browserCalls: browserCallsEnabled() }));

app.get('/api/personas', (_req, res) => {
  res.json(Object.values(PERSONAS).map(({ key, title, card }) => ({ key, title, card })));
});

// Judge page: "Get a call from Saathi"
app.post('/api/call', async (req, res) => {
  const phone = normalizePhone(req.body?.phone);
  const familyPhone = req.body?.familyPhone ? normalizePhone(req.body.familyPhone) : null;
  if (!phone) return res.status(400).json({ error: 'Please enter a phone number like +1 732 555 0100.' });
  if (req.body?.familyPhone && !familyPhone) return res.status(400).json({ error: 'The family number does not look right.' });
  if (!isAllowedDestination(phone) || (familyPhone && !isAllowedDestination(familyPhone))) {
    return res.status(400).json({ error: 'The demo can call US and Canadian numbers only.' });
  }
  if (req.body?.consent !== true) return res.status(400).json({ error: 'Please confirm you agree to receive the call.' });
  const limit = checkLimits({ phone, ip: req.ip, perNumberPerDay: config.demo.callsPerNumberPerDay, globalPerHour: config.demo.callsPerHourGlobal });
  if (!limit.ok) return res.status(429).json({ error: limit.reason });
  try {
    const { callId } = await startDemoCall({ phone, personaKey: req.body?.persona, familyPhone });
    res.json({ callId });
  } catch (e) {
    console.error('[api/call]', e.message);
    res.status(500).json({ error: 'Saathi could not place the call just now. Please try the phone number instead.' });
  }
});

// Browser demo: a short-lived Voice SDK token, outgoing calls to our TwiML App only.
const browserCallsEnabled = () => telephony.browserCallsEnabled();

app.post('/api/browser-call', async (req, res) => {
  if (!browserCallsEnabled()) return res.status(404).json({ error: 'Browser calls are not set up on this server.' });
  const familyPhone = req.body?.familyPhone ? normalizePhone(req.body.familyPhone) : null;
  if (req.body?.familyPhone && (!familyPhone || !isAllowedDestination(familyPhone))) {
    return res.status(400).json({ error: 'The family number must be a US or Canadian number.' });
  }
  if (familyPhone && req.body?.consent !== true) return res.status(400).json({ error: 'Please confirm the family number agrees to a text and a call.' });
  const limit = checkLimits({ phone: `browser:${req.ip}`, ip: req.ip, perNumberPerDay: config.demo.callsPerNumberPerDay, globalPerHour: config.demo.callsPerHourGlobal });
  if (!limit.ok) return res.status(429).json({ error: limit.reason });
  const call = await prepareBrowserCall({ personaKey: req.body?.persona, familyPhone });
  res.json({ callId: call.id, token: telephony.browserToken(`judge-${call.id.slice(0, 8)}`) });
});

// Twilio: the TwiML App's Voice URL. The browser passes the callId it was given.
app.post('/twiml/browser', twilioOnly, async (req, res) => {
  const call = req.body.callId ? await db.getCall(req.body.callId) : null;
  if (!call || call.status !== 'ringing') return xml(res, hangupTwiml());
  await db.updateCall(call.id, { call_sid: req.body.CallSid });
  const parent = await db.getParent(call.parent_id);
  const medications = await db.getMedications(parent.id);
  xml(res, relayTwiml({ callId: call.id, parent, medications }));
});

app.get('/api/calls', async (_req, res) => {
  const calls = await db.recentCalls(25);
  res.json(calls.map((c) => ({ id: c.id, persona: c.persona, status: c.status, started_at: c.started_at, avg_first_token_ms: c.avg_first_token_ms, languages_used: c.languages_used })));
});

app.get('/api/calls/:id', async (req, res) => {
  const call = await db.getCall(req.params.id);
  if (!call) return res.status(404).json({ error: 'Not found' });
  const parent = await db.getParent(call.parent_id);
  const [turns, meds, wellbeing, alerts, medList] = await Promise.all([
    db.getTurns(call.id), db.getMedicationEvents(call.id), db.getWellbeing(call.id), db.getAlerts(call.id),
    parent ? db.getMedications(parent.id) : [],
  ]);
  res.json({
    call: { ...call, call_sid: undefined },
    parent: parent && { name: parent.name, family_name: parent.family_name, phone: maskPhone(parent.phone), family_phone: maskPhone(parent.family_phone) },
    medications: medList.map((m) => ({ name: m.name, schedule: m.schedule })),
    turns, medicationEvents: meds, wellbeing, alerts,
  });
});

// Live dashboard stream (Server-Sent Events)
app.get('/api/calls/:id/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  const unsub = subscribe(req.params.id, (evt) => res.write(`data: ${JSON.stringify(evt)}\n\n`));
  const ping = setInterval(() => res.write(': ping\n\n'), 20000);
  req.on('close', () => { unsub(); clearInterval(ping); });
});

// Twilio: outbound call answered (after answering-machine detection)
app.post('/twiml/outbound', twilioOnly, async (req, res) => {
  const call = await db.getCall(req.query.callId);
  if (!call) return xml(res, hangupTwiml());
  const parent = await db.getParent(call.parent_id);
  const answeredBy = req.body.AnsweredBy || '';
  if (answeredBy.startsWith('machine') || answeredBy === 'fax') {
    await db.updateCall(call.id, { status: 'voicemail', ended_at: new Date().toISOString() });
    const body = `Saathi: ${parent.name}'s check-in call went to voicemail. You may want to give them a ring.`;
    telephony.sendSms(parent.family_phone, body).catch(() => {});
    return xml(res, voicemailTwiml(parent));
  }
  const medications = await db.getMedications(parent.id);
  xml(res, relayTwiml({ callId: call.id, parent, medications }));
});

// Twilio: someone dials Saathi's number. Known parents get their own check-in; anyone else becomes Kamla-ji (or INBOUND_PERSONA).
app.post('/twiml/inbound', twilioOnly, async (req, res) => {
  const from = normalizePhone(req.body.From);
  let parent = from ? await db.getParentByPhone(from) : null;
  if (!parent) {
    const persona = getPersona(process.env.INBOUND_PERSONA || 'kamla');
    parent = await db.upsertParent({ phone: from || `anon-${Date.now()}`, ...persona.parent, family_phone: config.demo.defaultFamilyPhone || null, is_demo: true, consent_recorded_at: new Date().toISOString() });
    await db.setMedications(parent.id, persona.medications);
  }
  const call = await db.createCall({ parent_id: parent.id, call_sid: req.body.CallSid, persona: parent.is_demo ? (process.env.INBOUND_PERSONA || 'kamla') : null, status: 'in-progress' });
  const medications = await db.getMedications(parent.id);
  xml(res, relayTwiml({ callId: call.id, parent, medications }));
});

// Twilio: ConversationRelay session finished. Warm-transfer if Saathi asked for it.
app.post('/twilio/connect-action', twilioOnly, async (req, res) => {
  const call = await db.getCall(req.query.callId);
  let data = {};
  try { data = JSON.parse(req.body.HandoffData || '{}'); } catch { /* ignore */ }
  if (call && data.kind === 'handoff') {
    const parent = await db.getParent(call.parent_id);
    if (parent?.family_phone) {
      whispers.set(call.id, data.whisper || `${parent.name} asked to talk to you during the Saathi check-in.`);
      await db.updateCall(call.id, { status: 'handed-off' });
      return xml(res, handoffTwiml({ callId: call.id, familyPhone: parent.family_phone }));
    }
  }
  if (req.body.ErrorCode) console.error('[connect-action]', req.body.ErrorCode, req.body.ErrorMessage);
  xml(res, hangupTwiml());
});

// Twilio: the family member answered; they hear this privately before being connected.
app.post('/twiml/whisper', twilioOnly, (req, res) => {
  xml(res, whisperTwiml(whispers.get(req.query.callId) || 'Your parent asked to talk to you.'));
});

app.post('/twilio/dial-done', twilioOnly, async (req, res) => {
  const call = await db.getCall(req.query.callId);
  const parent = call ? await db.getParent(call.parent_id) : null;
  const answered = req.body.DialCallStatus === 'completed';
  xml(res, dialDoneTwiml(answered, parent));
});

// Twilio: call status (used for no-answer / busy / failed)
app.post('/twilio/status', twilioOnly, async (req, res) => {
  const status = req.body.CallStatus;
  if (['no-answer', 'busy', 'failed', 'canceled'].includes(status)) {
    await handleMissedCall(req.query.callId, status === 'canceled' ? 'failed' : status, Number(req.query.attempt || 1)).catch((e) => console.error('[status]', e.message));
  }
  res.sendStatus(204);
});

// External cron trigger (e.g. a Fly.io scheduled machine or Supabase pg_cron + pg_net)
app.post('/api/cron/run-due', async (req, res) => {
  if (!config.scheduler.cronSecret || req.header('x-cron-secret') !== config.scheduler.cronSecret) return res.sendStatus(401);
  const started = await runDue();
  res.json({ started: started.length });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/relay' });
telephony.attachLiveSessions(wss);

server.listen(config.port, () => {
  console.log(`Saathi listening on :${config.port} (store: ${db.kind}, model: ${config.anthropicModel})`);
  if (config.scheduler.enabled) startScheduler();
});
