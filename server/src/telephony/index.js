// Telephony boundary. The call brain (conversation.js, agent.js, tools.js, prompt.js, db.js)
// never imports a phone provider directly; it uses this object. A provider supplies:
//   placeCall({ to, answerUrl, statusUrl }) -> { providerCallId }
//   sendSms(to, body) -> { ok, sid | reason }        (best effort, never throws)
//   placeAlertCall({ to, message }) -> { ok, sid | reason }  (spoken emergency alert, never throws)
//   validateRequest(req) -> boolean                   (webhook authenticity)
//   browserCallsEnabled() / browserToken(identity)    (optional in-browser calling)
//   attachLiveSessions(wss, deps)                     (feeds live audio-text events into CallSession)
//   responses.{conversation, voicemail, handoff, whisper, dialDone, hangup}
// Twilio is the provider.
import { twilioProvider } from './twilio/index.js';

export const telephony = twilioProvider;
