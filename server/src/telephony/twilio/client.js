import twilio from 'twilio';
import { config } from '../../config.js';

let client = null;
export function twilioClient() {
  if (!client && config.twilio.accountSid && config.twilio.authToken) {
    client = twilio(config.twilio.accountSid, config.twilio.authToken);
  }
  return client;
}

// Sends an SMS. Best effort: never throws into the call flow. US numbers need A2P 10DLC
// or toll-free verification for SMS to be delivered, so the dashboard always shows the text too.
export async function sendSms(to, body) {
  const c = twilioClient();
  if (!c || !to) return { ok: false, reason: !c ? 'twilio-not-configured' : 'no-recipient' };
  try {
    const msg = await c.messages.create({ to, from: config.twilio.fromNumber, body });
    return { ok: true, sid: msg.sid };
  } catch (err) {
    console.error('[sms] failed', err.code, err.message);
    return { ok: false, reason: `twilio-error-${err.code || 'unknown'}` };
  }
}

export function validateTwilioRequest(req) {
  if (!config.twilio.validateSignatures || !config.twilio.authToken) return true;
  const sig = req.header('X-Twilio-Signature');
  const url = config.publicUrl + req.originalUrl;
  return twilio.validateRequest(config.twilio.authToken, sig || '', url, req.body || {});
}

// Places an outbound call. Twilio fetches TwiML from answerUrl once the line is answered.
export async function placeCall({ to, answerUrl, statusUrl }) {
  const c = twilioClient();
  if (!c) throw new Error('Twilio is not configured (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN).');
  const call = await c.calls.create({
    to,
    from: config.twilio.fromNumber,
    url: answerUrl,
    machineDetection: 'Enable',
    timeout: 30,
    statusCallback: statusUrl,
    statusCallbackEvent: ['completed'],
  });
  return { providerCallId: call.sid };
}

// Emergency alert: a separate call to the family that speaks a short message twice.
// Best effort, like SMS: never throws into the call flow.
export async function placeAlertCall({ to, message }) {
  const c = twilioClient();
  if (!c || !to) return { ok: false, reason: !c ? 'twilio-not-configured' : 'no-recipient' };
  try {
    const vr = new twilio.twiml.VoiceResponse();
    vr.pause({ length: 1 });
    vr.say(message);
    vr.pause({ length: 1 });
    vr.say(`Again: ${message}`);
    const call = await c.calls.create({ to, from: config.twilio.fromNumber, twiml: vr.toString(), timeout: 30 });
    return { ok: true, sid: call.sid };
  } catch (err) {
    console.error('[alert-call] failed', err.code, err.message);
    return { ok: false, reason: `twilio-error-${err.code || 'unknown'}` };
  }
}

// Browser calling (Voice JavaScript SDK): a short-lived token for outgoing calls to our TwiML App.
export function browserCallsEnabled() {
  const t = config.twilio;
  return Boolean(t.accountSid && t.apiKeySid && t.apiKeySecret && t.twimlAppSid);
}

export function browserToken(identity) {
  const { AccessToken } = twilio.jwt;
  const token = new AccessToken(config.twilio.accountSid, config.twilio.apiKeySid, config.twilio.apiKeySecret, { identity, ttl: 600 });
  token.addGrant(new AccessToken.VoiceGrant({ outgoingApplicationSid: config.twilio.twimlAppSid, incomingAllow: false }));
  return token.toJwt();
}
