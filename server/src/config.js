import 'dotenv/config';

const env = process.env;

export const config = {
  port: Number(env.PORT || 8080),
  // Public https base URL of this server, e.g. https://saathi-call.fly.dev
  publicUrl: (env.PUBLIC_URL || 'http://localhost:8080').replace(/\/$/, ''),

  anthropicModel: env.CLAUDE_MODEL || 'claude-haiku-5-5',
  maxReplyTokens: Number(env.CLAUDE_MAX_TOKENS || 400),

  twilio: {
    accountSid: env.TWILIO_ACCOUNT_SID,
    authToken: env.TWILIO_AUTH_TOKEN,
    fromNumber: env.TWILIO_PHONE_NUMBER, // E.164, the number Saathi calls from
    validateSignatures: env.TWILIO_VALIDATE_SIGNATURES !== 'false',
    // Optional: lets visitors talk to Saathi from the browser (Voice JavaScript SDK).
    apiKeySid: env.TWILIO_API_KEY_SID,
    apiKeySecret: env.TWILIO_API_KEY_SECRET,
    twimlAppSid: env.TWILIO_TWIML_APP_SID,
  },

  voice: {
    // ElevenLabs voice IDs. Pin one warm voice; "multi" lets it speak Hindi and English.
    elevenLabsVoice: env.ELEVENLABS_VOICE_ID || 'UgBBYS2sOqTuMpoF3BR0',
    speechModel: env.DEEPGRAM_MODEL || 'nova-3-general',
    interruptSensitivity: env.INTERRUPT_SENSITIVITY || 'medium',
  },

  supabase: {
    url: env.SUPABASE_URL,
    serviceKey: env.SUPABASE_SERVICE_ROLE_KEY,
  },

  demo: {
    // Number that receives the "family" SMS and warm transfer when a judge leaves it blank.
    defaultFamilyPhone: env.DEMO_FAMILY_PHONE || '',
    callsPerNumberPerDay: Number(env.CALLS_PER_NUMBER_PER_DAY || 5),
    callsPerHourGlobal: Number(env.CALLS_PER_HOUR_GLOBAL || 40),
  },

  silence: {
    // Seconds without caller speech after Saathi finishes a reply before it checks in.
    promptAfterSec: Number(env.SILENCE_PROMPT_SEC || 12),
    maxPrompts: Number(env.SILENCE_MAX_PROMPTS || 2),
  },

  scheduler: {
    enabled: env.ENABLE_SCHEDULER === 'true',
    cronSecret: env.CRON_SECRET || '',
  },
};

export function wsUrl() {
  return config.publicUrl.replace(/^http/, 'ws') + '/relay';
}
