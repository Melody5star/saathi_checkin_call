# साथी Saathi Check-in Call

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

**A warm daily phone call for elderly parents, in Hindi or English (whichever they drift into), that checks medicines and wellbeing and keeps their busy children in the loop.**

Built for the Twilio Voice AI Hackathon, Track 1 (The Voice AI Agent).

## Try it

- **Get a call:** open the demo page, pick a persona card, enter your number, and your phone rings in a few seconds. Or press **Talk in this browser** to talk from your laptop with no phone at all.
- **Call it:** dial the Saathi number shown on the page any time. You'll be Kamla-ji, 78.
- **Be difficult:** interrupt it, switch to Hindi halfway through a sentence, go quiet, ask for a dose, say your chest feels tight, press 0 to reach "family".

## Who it's for

Millions of elderly South Asian parents live with or near their adult children in the US. Many won't use apps, but every one of them answers the phone. Their children worry all day at work: did Mummy take her BP tablet? Is Papa's knee worse? Saathi makes the call, in the language the parent actually speaks, and texts the child a three-line summary.

## What one call does

1. Calls the parent at their scheduled time (or when a judge asks for a demo call).
2. Greets them by name and remembers yesterday ("Is your knee any better today?").
3. Goes through each medicine on their list: taken, not taken, or not sure.
4. Asks about sleep, food, mood and pain.
5. Listens for red flags: chest pain, breathlessness, a fall, confusion, sounding very alone.
6. Ends warmly and texts the family a short summary.
7. On a red flag: tells them to hang up and call 911 right away, texts the family, places a separate alert call to the family member and ends its own call, so the parent's phone line is free for 911. With no family number on file, it stays on the line instead.

Saathi never gives dosing or medical advice, never says "you're fine", and says plainly that it is an AI if asked.

## How it uses Twilio

| Twilio product | What Saathi uses it for |
| --- | --- |
| **ConversationRelay** | The whole live conversation: Deepgram `nova-3` speech recognition with `language="multi"` for Hindi/English code-switching, an ElevenLabs multilingual voice, barge-in (`interruptible="speech"`), backchannel and echo filtering, keypad input, and medicine-name speech hints. |
| **Programmable Voice** | Outbound calls (`calls.create`) with answering-machine detection, inbound calls to the Saathi number, `<Connect action>` to hand off, `<Dial>` with a whisper URL when the parent asks for their family, and a separate spoken alert call to the family in an emergency. |
| **Voice JavaScript SDK** | The "Talk in this browser" button, so judges can try it without a phone call. |
| **Programmable Messaging** | The family summary text, urgent alerts, missed-call and went-quiet notices. |

The model is Claude (Haiku 5.5), streamed token by token into ConversationRelay, with six tools: `log_medication`, `record_wellbeing`, `flag_red_alert`, `send_family_summary`, `handoff_to_family`, `end_call`.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full design.

## Run it locally

```bash
cd server
cp ../.env.example .env      # fill in your keys
npm install
npm test                     # 16 tests, no keys needed
npm run eval                 # text-only rehearsal against Claude (a few cents)
npm start                    # http://localhost:8080
```

Twilio has to reach your server, so expose it with a tunnel (for example `ngrok http 8080`) and set `PUBLIC_URL` to the tunnel's https address. Then in the Twilio Console set your number's **A call comes in** webhook to `POST {PUBLIC_URL}/twiml/inbound`.

Without Supabase settings, data is kept in memory, which is fine for trying it out. For a lasting database, run [`supabase/schema.sql`](supabase/schema.sql) in your Supabase project's SQL editor and set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.

## Deploy

ConversationRelay needs a server that holds WebSockets open, so Saathi runs on Fly.io (not a serverless host):

```bash
fly launch --no-deploy --copy-config
fly secrets set ANTHROPIC_API_KEY=... TWILIO_ACCOUNT_SID=... TWILIO_AUTH_TOKEN=... TWILIO_PHONE_NUMBER=+1... PUBLIC_URL=https://saathi-checkin.fly.dev
fly deploy
```

The same server serves the demo page, the live dashboard, the Twilio webhooks and the `/relay` WebSocket. The machine is kept running (no auto-stop) so live calls are never cut off.

## Safety and cost limits on the public demo

- US and Canadian numbers only, explicit consent checkbox, 5 calls per number per day, 40 calls per hour in total, 10 per hour per visitor.
- Twilio request signatures are checked on every webhook.
- Phone numbers are masked on the dashboard.

## Project layout

```
server/src/          Node.js server (Express + ws)
  conversation.js    one live call: streaming, barge-in, silence, keypad, handoff, wrap-up
  agent.js           Claude streaming turn loop with tools
  tools.js           the six tools
  prompt.js          Saathi's persona, call flow and safety rules
  calls.js           outbound calls, browser calls, missed-call retry
  index.js           HTTP routes, webhooks, live dashboard events
  telephony/twilio/  ConversationRelay adapter, TwiML, calls, SMS, browser tokens
server/public/    demo page and live dashboard
server/test/      tests (fake Claude client, in-memory store)
scripts/eval.js   text-only rehearsal of scripted calls against Claude
supabase/         database schema
docs/             architecture, Devpost text, video script
```

## Licence

MIT. See [LICENSE](LICENSE).
