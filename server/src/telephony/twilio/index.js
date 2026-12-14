// Twilio provider: ConversationRelay for the live conversation, Programmable Voice for
// calls, emergency alert calls and warm transfer, Messaging for family texts, Voice JS SDK for browser calls.
import { sendSms, validateTwilioRequest, placeCall, placeAlertCall, browserCallsEnabled, browserToken } from './client.js';
import * as twiml from './twiml.js';
import { attachConversationRelay } from './conversationRelay.js';

export const twilioProvider = {
  name: 'twilio',
  placeCall,
  placeAlertCall,
  sendSms,
  validateRequest: validateTwilioRequest,
  browserCallsEnabled,
  browserToken,
  attachLiveSessions: attachConversationRelay,
  // Call-control documents returned from webhooks.
  responses: {
    conversation: twiml.relayTwiml,
    voicemail: twiml.voicemailTwiml,
    handoff: twiml.handoffTwiml,
    whisper: twiml.whisperTwiml,
    dialDone: twiml.dialDoneTwiml,
    hangup: twiml.hangupTwiml,
  },
};
