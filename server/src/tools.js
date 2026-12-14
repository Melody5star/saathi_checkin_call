// Tools Saathi can call during a check-in. Every tool writes to the database and
// emits a dashboard event, so each call leaves a visible record of real work.
import { telephony } from './telephony/index.js';

const str = { type: 'string' };

export const TOOL_DEFS = [
  {
    name: 'log_medication',
    description: 'Record whether the parent took one medicine from their list today. Call once per medicine, as soon as they answer.',
    input_schema: {
      type: 'object',
      properties: {
        medication: { type: 'string', description: 'Medicine name as it appears on their list.' },
        status: { type: 'string', enum: ['taken', 'not_taken', 'unsure'] },
        note: { type: 'string', description: 'Short note, e.g. "will take after lunch". Optional.' },
      },
      required: ['medication', 'status'],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: 'record_wellbeing',
    description: 'Record how the parent is today. Call once, after asking about sleep, food, mood and pain. Use short plain-English phrases; use "not asked" for anything you could not ask.',
    input_schema: {
      type: 'object',
      properties: { sleep: str, food: str, mood: str, pain: str,
        note: { type: 'string', description: 'Anything else the family should know, including any request for medical advice.' } },
      required: ['sleep', 'food', 'mood', 'pain', 'note'],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: 'flag_red_alert',
    description: 'Raise an alert to the family. severity "urgent" for possible emergencies (heart attack warning signs, breathing trouble, fall with injury, stroke signs, self-harm), "concern" for things that need attention soon but are not emergencies. Texts the family immediately. For urgent, it also places a separate call to the family and ends this call, so the parent\'s line is free to dial 911.',
    input_schema: {
      type: 'object',
      properties: {
        severity: { type: 'string', enum: ['urgent', 'concern'] },
        reason: { type: 'string', description: 'One sentence in English for the family, quoting what the parent said.' },
      },
      required: ['severity', 'reason'],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: 'send_family_summary',
    description: 'Text the family a summary at the end of the call. Exactly three short lines in English: medicines, wellbeing, anything to follow up.',
    input_schema: {
      type: 'object',
      properties: { summary: { type: 'string' } },
      required: ['summary'],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: 'handoff_to_family',
    description: 'Warm-transfer the call to the family member when the parent asks for their family or a real person. Never use it for an emergency: flag_red_alert already calls the family, and a transfer would keep the parent\'s line busy when they need to dial 911. Say one short sentence first telling them you are connecting them.',
    input_schema: {
      type: 'object',
      properties: { whisper: { type: 'string', description: 'One or two sentences in English that the family member hears privately before being connected, e.g. "Your mother says her chest feels heavy. She was told to call 911 if it is an emergency."' } },
      required: ['whisper'],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: 'end_call',
    description: 'Hang up after your goodbye has been said and the family summary has been sent.',
    input_schema: { type: 'object', properties: {}, required: [], additionalProperties: false },
    strict: true,
  },
];

export async function runTool(name, input, ctx) {
  const { db, call, parent, familyPhone, emit } = ctx;
  const sendSms = ctx.sendSms || ((to, body) => telephony.sendSms(to, body));
  switch (name) {
    case 'log_medication': {
      const row = await db.addMedicationEvent({ call_id: call.id, parent_id: parent.id, medication: input.medication, status: input.status, note: input.note || null });
      emit('medication', { medication: row.medication, status: row.status, note: row.note });
      return `Logged: ${input.medication} = ${input.status}.`;
    }
    case 'record_wellbeing': {
      const row = await db.addWellbeing({ call_id: call.id, parent_id: parent.id, ...input });
      emit('wellbeing', { sleep: row.sleep, food: row.food, mood: row.mood, pain: row.pain, note: row.note });
      return 'Wellbeing recorded.';
    }
    case 'flag_red_alert': {
      if (input.severity === 'urgent') ctx.urgentRaised = true;
      const alert = await db.addAlert({ call_id: call.id, parent_id: parent.id, severity: input.severity, reason: input.reason });
      const urgent = input.severity === 'urgent';
      const prefix = urgent ? 'URGENT from Saathi' : 'Saathi check-in concern';
      const body = `${prefix}: ${parent.name}. ${input.reason}${urgent ? ` Saathi told them to hang up and call 911 right away${familyPhone ? ' and is calling you now' : ''}.` : ''}`;
      const sms = await sendSms(familyPhone, body);
      let called = null;
      if (urgent && familyPhone) {
        // A separate call, so the parent's own line stays free to dial 911.
        const alertCall = ctx.alertCall || ((to, message) => telephony.placeAlertCall({ to, message }));
        const spoken = `This is Saathi, calling about ${parent.name}. ${input.reason} Saathi told ${parent.name} to hang up and call 9 1 1 right away. Please call ${parent.name} or emergency services now.`;
        called = await alertCall(familyPhone, spoken);
        ctx.pendingEnd = { kind: 'end' };
        emit('family_call', { message: spoken, placed: Boolean(called?.ok) });
      }
      await db.updateAlert(alert.id, { family_notified: Boolean(sms.ok || called?.ok) });
      emit('alert', { severity: input.severity, reason: input.reason, sms: body, smsDelivered: sms.ok });
      if (!urgent) return sms.ok ? 'Alert saved and family texted.' : 'Alert saved. The family text could not be sent.';
      return familyPhone
        ? 'Alert saved, and the family is being texted and called. This call will end after your sentence so their line is free for 911. Do not call handoff_to_family.'
        : 'Alert saved. No family number is on file. Tell them again to hang up and call 9 1 1, and stay with them if they stay on the line.';
    }
    case 'send_family_summary': {
      const body = `Saathi check-in for ${parent.name}:\n${input.summary}`;
      await db.updateCall(call.id, { summary: input.summary });
      const sms = await sendSms(familyPhone, body);
      emit('summary', { summary: input.summary, sms: body, smsDelivered: sms.ok });
      return 'Summary sent to the family.';
    }
    case 'handoff_to_family': {
      if (ctx.urgentRaised && familyPhone) {
        return 'The family is already being called separately. Do not transfer: the call will end so their line is free for 911.';
      }
      if (familyPhone) ctx.pendingEnd = { kind: 'handoff', whisper: input.whisper };
      emit('handoff', { whisper: input.whisper, to: familyPhone ? 'family' : 'none' });
      return familyPhone
        ? 'The transfer will start as soon as you finish speaking. Say one short sentence telling them you are connecting them now.'
        : 'No family number is on file, so the transfer cannot happen. Tell them you have alerted the family, remind them to call 911 if it is an emergency, and stay with them.';
    }
    case 'end_call': {
      ctx.pendingEnd = { kind: 'end' };
      return 'Call will end after your last sentence. Do not say anything more unless they speak again.';
    }
    default:
      return `Unknown tool ${name}.`;
  }
}
