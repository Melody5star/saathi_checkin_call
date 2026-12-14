import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhone, isAllowedDestination, maskPhone } from '../src/calls.js';
import { relayTwiml, handoffTwiml } from '../src/telephony/twilio/twiml.js';
import { TOOL_DEFS } from '../src/tools.js';

test('phone helpers', () => {
  assert.equal(normalizePhone('(732) 555-0100'), '+17325550100');
  assert.equal(normalizePhone('+1 732 555 0100'), '+17325550100');
  assert.equal(normalizePhone('12'), null);
  assert.equal(isAllowedDestination('+17325550100'), true);
  assert.equal(isAllowedDestination('+919812345678'), false);
  assert.match(maskPhone('+17325550100'), /0100$/);
  assert.doesNotMatch(maskPhone('+17325550100'), /732555/);
});

test('ConversationRelay TwiML has multilingual settings and the call id', () => {
  const xml = relayTwiml({ callId: 'abc', parent: { preferred_language: 'hi' }, medications: [{ name: 'Amlodipine 5 mg' }] });
  assert.match(xml, /<ConversationRelay/);
  assert.match(xml, /language="multi"/);
  assert.match(xml, /name="callId" value="abc"/);
  assert.match(xml, /Amlodipine/);
  assert.match(xml, /connect-action\?callId=abc/);
});

test('handoff TwiML dials family with a whisper', () => {
  const xml = handoffTwiml({ callId: 'abc', familyPhone: '+19085550199' });
  assert.match(xml, /<Dial/);
  assert.match(xml, /\+19085550199/);
  assert.match(xml, /whisper/);
});

test('tool schemas are strict-ready', () => {
  for (const t of TOOL_DEFS) {
    assert.equal(t.input_schema.type, 'object', t.name);
    assert.equal(t.input_schema.additionalProperties, false, t.name);
    assert.ok(Array.isArray(t.input_schema.required), t.name);
  }
});

test('the call brain never imports a phone provider directly', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const f of ['conversation.js', 'agent.js', 'tools.js', 'prompt.js', 'db.js', 'calls.js']) {
    const src = await readFile(new URL(`../src/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /from ['"]twilio['"]|telephony\/twilio/, f);
  }
});
