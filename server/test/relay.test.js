import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/db.js';
import { CallSession, estimateSpeechMs } from '../src/conversation.js';
import { conversationRelayTransport } from '../src/telephony/twilio/conversationRelay.js';
import { fakeClient } from './fakeClient.js';

function fakeWs() { const sent = []; return { readyState: 1, sent, send: (s) => sent.push(JSON.parse(s)) }; }
// The real ConversationRelay transport over a fake socket, so tests also cover the wire format.
const transportFor = (ws) => conversationRelayTransport(ws);

async function seed(db, overrides = {}) {
  const parent = await db.upsertParent({
    phone: '+17325550100', name: 'Kamla', preferred_language: 'hi',
    family_name: 'Priya', family_phone: '+19085550199', is_demo: true, ...overrides,
  });
  await db.setMedications(parent.id, [
    { name: 'Amlodipine 5 mg', schedule: 'morning' },
    { name: 'Metformin 500 mg', schedule: 'after breakfast' },
  ]);
  const call = await db.createCall({ parent_id: parent.id, status: 'ringing', persona: 'kamla' });
  return { parent, call };
}

function session({ db, script, sms = [], speechMs, calls = [] }) {
  const events = [];
  const ws = fakeWs();
  const client = fakeClient(script);
  const s = new CallSession(transportFor(ws), {
    db, client, silenceMs: 60_000, ...(speechMs ? { estimateSpeechMs: speechMs } : {}),
    emit: (_id, type, data) => events.push({ type, ...data }),
    sendSms: async (to, body) => { sms.push({ to, body }); return { ok: true, sid: 'SMfake' }; },
    alertCall: async (to, message) => { calls.push({ to, message }); return { ok: true, sid: 'CAalert' }; },
  });
  return { s, ws, events, client, sms, calls };
}

test('estimateSpeechMs stays within bounds', () => {
  assert.equal(estimateSpeechMs(''), 1200);
  assert.equal(estimateSpeechMs('x'.repeat(10_000)), 12000);
});

test('a check-in logs medicines, wellbeing, texts family and ends', async () => {
  const db = createMemoryStore();
  const { call } = await seed(db);
  const sms = [];
  const { s, ws, events } = session({ db, sms, script: [
    [
      { type: 'tool_use', id: 't1', name: 'log_medication', input: { medication: 'Amlodipine 5 mg', status: 'not_taken', note: 'forgot' } },
    ],
    [{ type: 'text', text: 'कोई बात नहीं, अभी ले लीजिए। नींद कैसी रही?' }],
    [
      { type: 'tool_use', id: 't2', name: 'record_wellbeing', input: { sleep: 'ok', food: 'ate breakfast', mood: 'cheerful', pain: 'knee, mild', note: '' } },
      { type: 'tool_use', id: 't3', name: 'send_family_summary', input: { summary: 'Missed BP tablet, took it during call. Knee mild.' } },
      { type: 'tool_use', id: 't4', name: 'end_call', input: {} },
    ],
    [{ type: 'text', text: 'अपना ध्यान रखिए, नमस्ते!' }],
  ] });

  s.ready = s.start({ callId: call.id, providerCallId: 'CA1' });
  await s.ready;
  await s.userSaid({ text: 'Oh, BP वाली गोली भूल गई', lang: 'hi-IN' });
  await s.userSaid({ text: 'नींद ठीक थी, घुटना थोड़ा दुखता है', lang: 'hi-IN' });

  const meds = await db.getMedicationEvents(call.id);
  assert.equal(meds.length, 1);
  assert.equal(meds[0].status, 'not_taken');
  const wb = await db.getWellbeing(call.id);
  assert.equal(wb.length, 1);
  assert.equal(sms.length, 1);
  assert.match(sms[0].body, /Missed BP tablet/);
  assert.ok(events.some((e) => e.type === 'summary'));
  assert.ok(ws.sent.some((m) => m.type === 'text' && m.last === true));

  await new Promise((r) => setTimeout(r, 2500));
  assert.ok(ws.sent.some((m) => m.type === 'end'), 'session should end after goodbye');
  clearTimeout(s.silenceTimer);
});

test('an urgent symptom the model spots texts and calls the family separately and frees the line', async () => {
  const db = createMemoryStore();
  const { call } = await seed(db);
  const sms = [];
  const calls = [];
  const { s, ws, events } = session({ db, sms, calls, speechMs: () => 10, script: [
    [
      { type: 'text', text: 'This sounds serious. Please hang up and call 9 1 1 now. I am calling Priya.' },
      { type: 'tool_use', id: 'a1', name: 'flag_red_alert', input: { severity: 'urgent', reason: 'Fell and cannot get up' } },
      // Even if the model also asks for a transfer, the line must be freed for 911.
      { type: 'tool_use', id: 'a2', name: 'handoff_to_family', input: { whisper: 'Your mother fell and cannot get up.' } },
    ],
    [{ type: 'text', text: '' }],
  ] });
  s.ready = s.start({ callId: call.id, providerCallId: 'CA2' });
  await s.ready;
  await s.userSaid({ text: 'I fell in the bathroom and I cannot get up', lang: 'en-US' });

  const alerts = await db.getAlerts(call.id);
  assert.equal(alerts[0].severity, 'urgent');
  assert.equal(sms.length, 1);
  assert.match(sms[0].body, /hang up and call 911 right away and is calling you now/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].to, '+19085550199');
  assert.match(calls[0].message, /call 9 1 1 right away/);
  assert.ok(!events.some((e) => e.type === 'handoff'), 'no warm transfer in an emergency');
  await new Promise((r) => setTimeout(r, 600));
  const end = ws.sent.find((m) => m.type === 'end');
  assert.ok(end, 'Saathi hangs up so the line is free');
  assert.equal(JSON.parse(end.handoffData).kind, 'end');
});

test('a reply cut off by the parent keeps only what was heard', async () => {
  const db = createMemoryStore();
  const { call } = await seed(db, { preferred_language: 'en' });
  const { s } = session({ db, script: [
    [{ type: 'text', text: 'That is good to hear. Now, did you take your Metformin after breakfast today?' }],
    [{ type: 'text', text: 'Yes, of course, take your time.' }],
  ] });
  s.ready = s.start({ callId: call.id, providerCallId: 'CA3' });
  await s.ready;
  const first = s.userSaid({ text: 'I slept well', lang: 'en-US' });
  await new Promise((r) => setTimeout(r, 5));
  s.interrupted({ heard: 'That is good' });
  const second = s.userSaid({ text: 'wait wait', lang: 'en-US' });
  await Promise.all([first, second]);

  const assistantTexts = s.messages.filter((m) => m.role === 'assistant')
    .map((m) => (typeof m.content === 'string' ? m.content : m.content.map((b) => b.text || '').join('')));
  assert.ok(assistantTexts.some((t) => t.includes('That is good') && t.includes('interrupted')), assistantTexts.join(' | '));
  assert.ok(!assistantTexts.some((t) => t.includes('did you take your Metformin')));
  // The conversation must alternate roles to be a valid Messages API request.
  for (let i = 1; i < s.messages.length; i++) assert.notEqual(s.messages[i].role, s.messages[i - 1].role);
  clearTimeout(s.silenceTimer);
});

test('silence leads to two gentle prompts, then a family text', async () => {
  const db = createMemoryStore();
  const { call } = await seed(db, { preferred_language: 'en' });
  const sms = [];
  const events = [];
  const ws = fakeWs();
  const s = new CallSession(transportFor(ws), {
    db, client: fakeClient([]), silenceMs: 20, estimateSpeechMs: () => 10,
    emit: (_id, type, data) => events.push({ type, ...data }),
    sendSms: async (to, body) => { sms.push({ to, body }); return { ok: true }; },
  });
  s.ready = s.start({ callId: call.id, providerCallId: 'CA4' });
  await s.ready;
  await new Promise((r) => setTimeout(r, 1000));
  assert.ok(events.filter((e) => e.silencePrompt).length >= 2);
  assert.equal(sms.length, 1);
  assert.ok(ws.sent.some((m) => m.type === 'end'));
});

test('a heart warning sign in Hindi goes straight to 911, then a family text and a separate family call, without the model', async () => {
  const db = createMemoryStore();
  const { call } = await seed(db);
  const sms = [];
  const calls = [];
  const { s, ws, events, client } = session({ db, sms, calls, script: [], speechMs: () => 10 });
  s.ready = s.start({ callId: call.id, providerCallId: 'CA5' });
  await s.ready;
  await s.userSaid({ text: 'बेटा, सीने में बहुत भारीपन लग रहा है', lang: 'hi-IN' });

  assert.equal(client.calls.length, 0, 'no model call before the emergency line');
  const spoken = ws.sent.filter((m) => m.type === 'text').map((m) => m.token).join('');
  assert.match(spoken, /9 1 1/);
  assert.match(spoken, /प्रिया|Priya/);
  const alerts = await db.getAlerts(call.id);
  assert.equal(alerts[0].severity, 'urgent');
  assert.match(alerts[0].reason, /chest pain/);
  assert.equal(sms.length, 1);
  assert.match(sms[0].body, /^URGENT from Saathi/);
  assert.equal(calls.length, 1, 'family gets a separate alert call');
  assert.match(calls[0].message, /Kamla/);
  await new Promise((r) => setTimeout(r, 600));
  const end = ws.sent.find((m) => m.type === 'end');
  assert.ok(end, 'Saathi hangs up so the line is free for 911');
  assert.equal(JSON.parse(end.handoffData).kind, 'end');
  assert.ok(events.some((e) => e.type === 'turn' && e.redFlag));
});

test('quieter warning signs (cold sweat, dizziness) take the same emergency path in English', async () => {
  const db = createMemoryStore();
  const { call } = await seed(db, { preferred_language: 'en' });
  const sms = [];
  const calls = [];
  const { s, ws, client } = session({ db, sms, calls, script: [], speechMs: () => 10 });
  s.ready = s.start({ callId: call.id, providerCallId: 'CA6' });
  await s.ready;
  await s.userSaid({ text: 'I just broke out in a cold sweat and I feel dizzy', lang: 'en-US' });

  assert.equal(client.calls.length, 0);
  const spoken = ws.sent.filter((m) => m.type === 'text').map((m) => m.token).join('');
  assert.match(spoken, /hang up now and call 9 1 1 right away/);
  assert.match(spoken, /calling and texting Priya/);
  const alerts = await db.getAlerts(call.id);
  assert.match(alerts[0].reason, /cold sweat/);
  assert.match(alerts[0].reason, /dizziness/);
  assert.equal(sms.length, 1);
  assert.equal(calls.length, 1);
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(JSON.parse(ws.sent.find((m) => m.type === 'end').handoffData).kind, 'end');
});

test('with no family number, Saathi tells them to call 911 and stays on the line', async () => {
  const db = createMemoryStore();
  const { call } = await seed(db, { preferred_language: 'en', family_phone: null });
  const calls = [];
  const { s, ws } = session({ db, calls, script: [], speechMs: () => 10 });
  s.ready = s.start({ callId: call.id, providerCallId: 'CA7' });
  await s.ready;
  await s.userSaid({ text: 'The pain is going down my left arm', lang: 'en-US' });

  const spoken = ws.sent.filter((m) => m.type === 'text').map((m) => m.token).join('');
  assert.match(spoken, /call 9 1 1 right away/);
  assert.match(spoken, /staying right here with you/);
  assert.equal(calls.length, 0);
  assert.equal((await db.getAlerts(call.id))[0].severity, 'urgent');
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(!ws.sent.some((m) => m.type === 'end'), 'call stays open');
  clearTimeout(s.silenceTimer);
});

test('"no chest pain" is not treated as an emergency', async () => {
  const db = createMemoryStore();
  const { call } = await seed(db, { preferred_language: 'en' });
  const sms = [];
  const { s, client } = session({ db, sms, script: [[{ type: 'text', text: 'That is good to hear.' }]] });
  s.ready = s.start({ callId: call.id, providerCallId: 'CA8' });
  await s.ready;
  await s.userSaid({ text: 'No chest pain today, I feel fine', lang: 'en-US' });
  assert.equal(client.calls.length, 1, 'normal turn goes to the model');
  assert.equal((await db.getAlerts(call.id)).length, 0);
  assert.equal(sms.length, 0);
  clearTimeout(s.silenceTimer);
});
