// The call brain: one live check-in conversation, independent of the phone provider.
// Handles streamed replies, barge-in, silence, keypad, handoff and wrap-up. It talks to the
// phone line only through a small transport ({ speak(token, last), end(data) }) that a
// telephony adapter supplies (see the provider adapters under telephony/).
import { config } from './config.js';
import { db as defaultDb } from './db.js';
import { emit as defaultEmit } from './events.js';
import { runTurn } from './agent.js';
import { runTool } from './tools.js';
import { heartWarningSigns } from './redflags.js';
import { callContextBlock, greetingFor } from './prompt.js';
import { getPersona } from './personas.js';
import { telephony } from './telephony/index.js';

export function estimateSpeechMs(text) {
  // ~14 characters per second for a calm TTS voice, with sane bounds.
  return Math.min(12000, Math.max(1200, Math.round((text || '').length * 72)));
}

function percentile(arr, p) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}

const liveCalls = new Set();

export class CallSession {
  constructor(transport, deps = {}) {
    this.transport = transport;
    this.db = deps.db || defaultDb;
    this.emitFn = deps.emit || defaultEmit;
    this.sendSms = deps.sendSms || ((to, body) => telephony.sendSms(to, body));
    this.client = deps.client; // optional Anthropic client override (tests)
    this.silenceMs = deps.silenceMs ?? config.silence.promptAfterSec * 1000;
    this.speechMs = deps.estimateSpeechMs || estimateSpeechMs; // overridable in tests
    this.messages = [];
    this.turnController = null;
    this.turnPromise = null;
    this.silenceTimer = null;
    this.silencePrompts = 0;
    this.latencies = [];
    this.languages = new Set();
    this.ended = false;
    this.lastUtterance = null;
  }

  emit(type, data) { if (this.call) this.emitFn(this.call.id, type, data); }
  // The line connected. providerCallId is the phone provider's own id for the call.
  async start({ callId, providerCallId }) {
    this.call = callId ? await this.db.getCall(callId) : null;
    // A finished call can't be reopened, and each call gets one live session.
    if (this.call && (['completed', 'handed-off', 'failed', 'no-answer', 'busy', 'voicemail', 'canceled'].includes(this.call.status) || liveCalls.has(this.call.id))) {
      console.warn('[relay] refusing setup for call', callId, this.call.status);
      this.call = null;
    }
    if (!this.call) {
      // Inbound calls are created by the /twiml/inbound webhook; anything else is unknown.
      console.warn('[relay] unknown call', callId);
      this.transport.end({ kind: 'end' });
      return;
    }
    liveCalls.add(this.call.id);
    this.parent = await this.db.getParent(this.call.parent_id);
    this.medications = await this.db.getMedications(this.parent.id);
    const last = await this.db.lastCompletedCall(this.parent.id, this.call.id);
    const lastNote = last?.summary || (this.call.persona ? getPersona(this.call.persona).yesterday : null);
    this.toolCtx = {
      db: this.db, call: this.call, parent: this.parent,
      familyPhone: this.parent.family_phone,
      emit: (type, data) => this.emit(type, data),
      sendSms: this.sendSms,
      pendingEnd: null,
    };
    this.contextBlock = callContextBlock({ parent: this.parent, medications: this.medications, lastCall: lastNote, persona: this.call.persona });
    const greeting = greetingFor(this.parent);
    this.messages = [
      { role: 'user', content: '[The phone call has connected. You have already greeted them with your opening line. Wait for their reply and continue the check-in.]' },
      { role: 'assistant', content: greeting },
    ];
    await this.db.updateCall(this.call.id, { status: 'in-progress', call_sid: providerCallId || this.call.call_sid });
    await this.db.addTurn({ call_id: this.call.id, speaker: 'saathi', text: greeting, lang: this.parent.preferred_language });
    this.emit('status', { status: 'in-progress' });
    this.emit('turn', { speaker: 'saathi', text: greeting });
    this.armSilence(this.speechMs(greeting));
  }

  pushUser(text) {
    const last = this.messages[this.messages.length - 1];
    if (last?.role === 'user') {
      const blocks = typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : last.content;
      last.content = [...blocks, { type: 'text', text }];
    } else {
      this.messages.push({ role: 'user', content: text });
    }
  }

  // A finished utterance from the parent. lang is the detected language tag, if any.
  async userSaid({ text: raw, lang }) {
    if (this.ready) await this.ready;
    if (!this.call || this.ended) return;
    const text = (raw || '').trim();
    if (!text) return;
    this.clearSilence();
    this.silencePrompts = 0;
    if (lang) this.languages.add(lang.slice(0, 2));

    // A new utterance while Saathi is mid-reply: stop the old reply first.
    if (this.turnController) {
      this.turnController.abort();
      await this.turnPromise?.catch(() => {});
    }
    // If the last reply was cut off, keep only what the parent actually heard.
    this.sealInterruptedReply();

    this.pushUser(text);
    await this.db.addTurn({ call_id: this.call.id, speaker: 'parent', text, lang: lang || null });
    this.emit('turn', { speaker: 'parent', text, lang });

    // Heart attack warning signs take a fixed path that doesn't wait on the model.
    if (!this.toolCtx.urgentRaised) {
      const signs = heartWarningSigns(text);
      if (signs.length) return this.heartEmergency(text, signs, lang);
    }

    this.turnController = new AbortController();
    const controller = this.turnController;
    this.turnPromise = this.respond(controller);
    await this.turnPromise;
    if (this.turnController === controller) this.turnController = null;
  }

  async respond(controller) {
    let result;
    try {
      result = await runTurn({
        messages: this.messages, contextBlock: this.contextBlock, toolCtx: this.toolCtx,
        client: this.client, signal: controller.signal,
      }, (token) => this.transport.speak(token, false));
    } catch (err) {
      console.error('[relay] model error', err.message);
      const sorry = this.parent.preferred_language === 'en'
        ? 'Sorry, I missed that. Could you say it again?'
        : 'माफ़ कीजिए, मैं ठीक से सुन नहीं पाई। एक बार फिर से बताएँगे?';
      this.transport.speak(sorry, true);
      this.messages.push({ role: 'assistant', content: sorry });
      this.armSilence(this.speechMs(sorry));
      return;
    }
    if (result.aborted) {
      this.pendingInterruptedText = result.text;
      return;
    }
    this.transport.speak('', true);
    if (result.firstTokenMs !== null) this.latencies.push(result.firstTokenMs);
    if (result.text.trim()) {
      await this.db.addTurn({ call_id: this.call.id, speaker: 'saathi', text: result.text.trim(), first_token_ms: result.firstTokenMs });
      this.emit('turn', { speaker: 'saathi', text: result.text.trim(), firstTokenMs: result.firstTokenMs });
    }
    const speakMs = this.speechMs(result.text);
    if (this.toolCtx.pendingEnd) {
      setTimeout(() => this.endSession(), result.text.trim() ? speakMs + 400 : 200);
    } else {
      this.armSilence(speakMs);
    }
  }

  // Tell them to call 911, text the family and transfer the call, with no questions first.
  async heartEmergency(text, signs, lang) {
    const en = lang ? !lang.toLowerCase().startsWith('hi') : this.parent.preferred_language === 'en';
    const family = this.parent.family_name || (en ? 'your family' : 'परिवार');
    const hasFamily = Boolean(this.parent.family_phone);
    const line = en
      ? `This could be serious. If this is an emergency, please hang up and call 9 1 1 right now. I've texted ${family}${hasFamily ? ` and I'm connecting you to ${family} now.` : ', and I am staying right here with you.'}`
      : `यह गंभीर हो सकता है। अगर यह इमरजेंसी है, तो अभी फ़ोन रखकर 9 1 1 पर कॉल कीजिए। मैंने ${family} को मैसेज कर दिया है${hasFamily ? ` और अभी आपको उनसे जोड़ रही हूँ।` : `, और मैं आपके साथ हूँ।`}`;
    this.transport.speak(line, true);
    const what = signs.map((s) => s.label).join('; ');
    await runTool('flag_red_alert', { severity: 'urgent', reason: `${this.parent.name} said: "${text}" (possible heart attack warning sign: ${what}).` }, this.toolCtx);
    await runTool('handoff_to_family', { whisper: `This is Saathi. ${this.parent.name} just said "${text}", which can be a heart attack warning sign. I told them to call 911 if it is an emergency. Connecting you now.` }, this.toolCtx);
    this.messages.push({ role: 'assistant', content: `${line} [Saathi raised an urgent alert, texted the family and started the transfer.]` });
    await this.db.addTurn({ call_id: this.call.id, speaker: 'saathi', text: line });
    this.emit('turn', { speaker: 'saathi', text: line, redFlag: signs.map((s) => s.key) });
    if (this.toolCtx.pendingEnd?.kind === 'handoff') {
      setTimeout(() => this.endSession(), this.speechMs(line) + 400);
    } else {
      this.armSilence(this.speechMs(line));
    }
  }

  // The parent talked over Saathi. heard = the part of the reply they actually heard.
  interrupted({ heard }) {
    this.clearSilence();
    this.lastUtterance = heard || '';
    if (this.turnController) this.turnController.abort();
    this.emit('interrupt', { heard: this.lastUtterance });
  }

  // Keeps the transcript honest: Claude should only "remember" the words the parent heard.
  sealInterruptedReply() {
    const heard = this.lastUtterance;
    this.lastUtterance = null;
    const partial = this.pendingInterruptedText;
    this.pendingInterruptedText = null;
    if (heard === null && !partial) return;
    const last = this.messages[this.messages.length - 1];
    const said = (heard ?? partial ?? '').trim();
    const text = said ? `${said}… [interrupted by ${this.parent.name}]` : '[interrupted before speaking]';
    if (last?.role === 'user') {
      this.messages.push({ role: 'assistant', content: text });
    } else if (last?.role === 'assistant' && typeof last.content === 'string') {
      last.content = text;
    } else if (last?.role === 'assistant' && Array.isArray(last.content)) {
      // A completed text reply that was later cut off: trim its spoken text.
      const hasTool = last.content.some((b) => b.type === 'tool_use');
      if (!hasTool) last.content = text;
    }
    if (this.call) this.db.addTurn({ call_id: this.call.id, speaker: 'saathi', text, interrupted: true }).catch(() => {});
  }

  async keyPressed(digit) {
    if (digit === '0' && this.parent?.family_phone && !this.ended) {
      this.clearSilence();
      if (this.turnController) this.turnController.abort();
      const line = this.parent.preferred_language === 'en'
        ? `Of course, connecting you to ${this.parent.family_name || 'your family'} now.`
        : `ज़रूर, मैं अभी आपको ${this.parent.family_name || 'परिवार'} से जोड़ रही हूँ।`;
      this.transport.speak(line, true);
      this.toolCtx.pendingEnd = { kind: 'handoff', whisper: `${this.parent.name} pressed 0 during the Saathi check-in to talk to you.` };
      this.emit('handoff', { whisper: this.toolCtx.pendingEnd.whisper, to: 'family' });
      setTimeout(() => this.endSession(), this.speechMs(line) + 400);
    }
  }

  armSilence(afterSpeechMs = 0) {
    this.clearSilence();
    if (this.ended || this.silenceMs <= 0) return;
    this.silenceTimer = setTimeout(() => this.onSilence(), afterSpeechMs + this.silenceMs);
  }

  clearSilence() { if (this.silenceTimer) clearTimeout(this.silenceTimer); this.silenceTimer = null; }

  async onSilence() {
    if (this.ended || this.turnController) return;
    this.silencePrompts += 1;
    const name = this.parent.name;
    const en = this.parent.preferred_language === 'en';
    if (this.silencePrompts <= config.silence.maxPrompts) {
      const line = this.silencePrompts === 1
        ? (en ? `${name}, are you still there?` : `${name}, क्या आप मुझे सुन पा रहे हैं?`)
        : (en ? `I can't hear you, ${name}. If you can hear me, just say hello.` : `${name}, मुझे आपकी आवाज़ नहीं आ रही। अगर आप सुन रहे हैं तो बस हैलो बोल दीजिए।`);
      this.transport.speak(line, true);
      if (this.messages[this.messages.length - 1]?.role !== 'user') this.messages.push({ role: 'user', content: '[No reply for a while.]' });
      this.messages.push({ role: 'assistant', content: line });
      this.emit('turn', { speaker: 'saathi', text: line, silencePrompt: true });
      this.armSilence(this.speechMs(line));
      return;
    }
    const bye = en ? `I'll let ${this.parent.family_name || 'your family'} know we spoke. Take care, ${name}.` : `मैं ${this.parent.family_name || 'परिवार'} को बता दूँगी। अपना ध्यान रखिए, ${name}।`;
    this.transport.speak(bye, true);
    this.silenceEnded = true;
    const body = `Saathi: ${name} went quiet during today's check-in and didn't answer after two tries. You may want to call them.`;
    const sms = await this.sendSms(this.parent.family_phone, body);
    await this.db.addAlert({ call_id: this.call.id, parent_id: this.parent.id, severity: 'concern', reason: 'No response during the call after two prompts.', family_notified: sms.ok });
    this.emit('alert', { severity: 'concern', reason: 'Went quiet during the call', sms: body, smsDelivered: sms.ok });
    this.toolCtx.pendingEnd = { kind: 'end' };
    setTimeout(() => this.endSession(), this.speechMs(bye) + 400);
  }

  endSession() {
    if (this.ended) return;
    this.ended = true;
    this.clearSilence();
    const pe = this.toolCtx?.pendingEnd;
    this.transport.end(pe?.kind === 'handoff' ? { kind: 'handoff', whisper: pe.whisper } : { kind: 'end' });
  }

  // Line closed (hang-up, handoff or end). Persist stats and make sure the family hears something.
  async close() {
    this.clearSilence();
    if (this.turnController) this.turnController.abort();
    if (!this.call) return;
    liveCalls.delete(this.call.id);
    const handedOff = this.toolCtx?.pendingEnd?.kind === 'handoff';
    const patch = {
      status: handedOff ? 'handed-off' : 'completed',
      ended_at: new Date().toISOString(),
      languages_used: [...this.languages],
      avg_first_token_ms: this.latencies.length ? Math.round(this.latencies.reduce((a, b) => a + b, 0) / this.latencies.length) : null,
      p90_first_token_ms: percentile(this.latencies, 90),
    };
    await this.db.updateCall(this.call.id, patch).catch((e) => console.error('[relay] close update', e.message));
    const fresh = await this.db.getCall(this.call.id).catch(() => null);
    if (!fresh?.summary && !this.silenceEnded) await this.fallbackSummary();
    this.emit('ended', { status: patch.status, avgFirstTokenMs: patch.avg_first_token_ms, p90FirstTokenMs: patch.p90_first_token_ms, languages: patch.languages_used });
  }

  // The parent hung up early: build the family text from what was logged, no model call needed.
  async fallbackSummary() {
    const meds = await this.db.getMedicationEvents(this.call.id).catch(() => []);
    const wb = (await this.db.getWellbeing(this.call.id).catch(() => []))[0];
    const label = { taken: 'taken', not_taken: 'NOT taken', unsure: 'not sure' };
    const medLine = meds.length ? `Medicines: ${meds.map((m) => `${m.medication.split(' (')[0]} ${label[m.status]}`).join(', ')}.` : 'Medicines: not covered (call ended early).';
    const wbLine = wb ? `Wellbeing: sleep ${wb.sleep}, food ${wb.food}, mood ${wb.mood}, pain ${wb.pain}.` : 'Wellbeing: not covered.';
    const summary = `${medLine}\n${wbLine}\nThe call ended before Saathi said goodbye.`;
    await this.db.updateCall(this.call.id, { summary }).catch(() => {});
    const body = `Saathi check-in for ${this.parent.name}:\n${summary}`;
    const sms = await this.sendSms(this.parent.family_phone, body);
    this.emit('summary', { summary, sms: body, smsDelivered: sms.ok, fallback: true });
  }
}
