import twilio from 'twilio';
import { config, wsUrl } from '../../config.js';
import { greetingFor } from '../../prompt.js';

const { VoiceResponse } = twilio.twiml;

// Medicine names and family words help Deepgram hear an accented, elderly voice correctly.
const BASE_HINTS = ['Saathi', 'dawai', 'goli', 'tablet', 'BP', 'sugar', 'Metformin', 'Amlodipine', 'Telma', 'Telmisartan',
  'Atorvastatin', 'Levothyroxine', 'Thyronorm', 'Ecosprin', 'Aspirin', 'Calcium', 'beta', 'beti', 'ghutna', 'neend'];

export function relayTwiml({ callId, parent, medications = [] }) {
  const vr = new VoiceResponse();
  const connect = vr.connect({ action: `${config.publicUrl}/twilio/connect-action?callId=${encodeURIComponent(callId)}` });
  const hints = [...new Set([...BASE_HINTS, ...medications.map((m) => m.name.split(' ')[0])])].join(',');
  const relay = connect.conversationRelay({
    url: wsUrl(),
    welcomeGreeting: greetingFor(parent),
    welcomeGreetingInterruptible: 'speech',
    language: 'multi',                 // automatic Hindi/English detection, per utterance
    transcriptionProvider: 'Deepgram', // required for multi
    speechModel: config.voice.speechModel,
    ttsProvider: 'ElevenLabs',         // required for multi; speaks Devanagari Hindi and English
    voice: config.voice.elevenLabsVoice,
    interruptible: 'speech',
    interruptSensitivity: config.voice.interruptSensitivity, // lower if TV noise keeps cutting Saathi off
    ignoreBackchannel: 'true',         // "haan", "hmm", "achha" shouldn't interrupt
    echoPromptFiltering: 'true',
    dtmfDetection: 'true',             // press 0 for family
    speechTimeout: 'auto',
    hints,
  });
  relay.language({ code: 'multi', ttsProvider: 'ElevenLabs', voice: config.voice.elevenLabsVoice, transcriptionProvider: 'Deepgram', speechModel: config.voice.speechModel });
  relay.parameter({ name: 'callId', value: callId });
  return vr.toString();
}

export function voicemailTwiml(parent) {
  const vr = new VoiceResponse();
  vr.pause({ length: 1 });
  vr.say({ voice: 'Polly.Aditi', language: 'en-IN' },
    `Hello ${parent.name}, this is Saathi with your daily check-in. I'll let ${parent.family_name || 'your family'} know I called. Take care.`);
  vr.hangup();
  return vr.toString();
}

export function handoffTwiml({ callId, familyPhone }) {
  const vr = new VoiceResponse();
  const dial = vr.dial({ callerId: config.twilio.fromNumber, timeout: 25, action: `${config.publicUrl}/twilio/dial-done?callId=${encodeURIComponent(callId)}` });
  dial.number({ url: `${config.publicUrl}/twiml/whisper?callId=${encodeURIComponent(callId)}` }, familyPhone);
  return vr.toString();
}

export function whisperTwiml(text) {
  const vr = new VoiceResponse();
  vr.say({ voice: 'Polly.Joanna' }, `Saathi here. ${text} Connecting you now.`);
  return vr.toString();
}

export function dialDoneTwiml(answered, parent) {
  const vr = new VoiceResponse();
  if (!answered) {
    vr.say({ voice: 'Polly.Aditi', language: 'en-IN' },
      `${parent?.family_name || 'Your family'} didn't pick up, but I have sent them a message. If this is an emergency, please hang up and call 9 1 1 now.`);
  }
  vr.hangup();
  return vr.toString();
}

export function hangupTwiml() {
  const vr = new VoiceResponse();
  vr.hangup();
  return vr.toString();
}
