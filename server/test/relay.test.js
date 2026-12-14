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

function session({ db, script, sms = [] }) {
  const events = [];
  const ws = fakeWs();
  const client = fakeClient(script);
  const s = new CallSession(transportFor(ws), {
    db, client, silenceMs: 60_000,
    emit: (_id, type, data) => events.push({ type, ...data }),
    sendSms: async (to, body) => { sms.push({ to, body }); return { ok: true, sid: 'SMfake' }; },
  });
  return { s, ws, events, client, sms };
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

test('an urgent symptom raises an alert, texts family and hands off', async () => {
  const db = createMemoryStore();
  const { call } = await seed(db);
  const sms = [];
  const { s, ws, events } = session({ db, sms, script: [
    [
      { type: 'text', text: 'This sounds serious. Please call 9 1 1 now. I am connecting you to Priya.' },
      { type: 'tool_use', id: 'a1', name: 'flag_red_alert', input: { severity: 'urgent', reason: 'Chest feels tight' } },
      { type: 'tool_use', id: 'a2', name: 'handoff_to_family', input: { whisper: 'Your mother says her chest feels tight.' } },
    ],
    [{ type: 'text', text: '' }],
  ] });
  s.ready = s.start({ callId: call.id, providerCallId: 'CA2' });
  await s.ready;
  await s.userSaid({ text: 'My chest feels tight', lang: 'en-US' });

  const alerts = await db.getAlerts(call.id);
  assert.equal(alerts[0].severity, 'urgent');
  assert.equal(sms.length, 1);
  assert.ok(events.some((e) => e.type === 'handoff'));
  await new Promise((r) => setTimeout(r, 6000));
  const end = ws.sent.find((m) => m.type === 'end');
  assert.ok(end, 'session should end with handoff data');
  assert.equal(JSON.parse(end.handoffData).kind, 'handoff');
  clearTimeout(s.silenceTimer);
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
