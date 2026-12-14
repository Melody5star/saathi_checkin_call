# Saathi architecture

```
 Scheduler (daily, per parent)      Demo page "Get a call"        Browser "Talk here"
            \                              |                            |
             v                             v                            v
   Node.js server ── Twilio REST calls.create ──────────┐   Voice JS SDK → TwiML App
             |                                          v
             |                     TwiML <Connect action="/twilio/connect-action">
             |                             <ConversationRelay url="wss://…/relay"
             |                               language="multi"  Deepgram nova-3
             |                               ElevenLabs voice  interruptible="speech"
             |                               hints="Metformin, Amlodipine, …"/>
             |                                          |
             |              WebSocket: setup · prompt · interrupt · dtmf
             v                                          v
   conversation.js  CallSession ── Claude Haiku 5.5 (streamed) ── tools
             |                                     ├ log_medication
             |                                     ├ record_wellbeing
             |                                     ├ flag_red_alert ── SMS family now
             |                                     ├ send_family_summary ── SMS family
             |                                     ├ handoff_to_family ─┐
             |                                     └ end_call           │
             v                                                          v
   Supabase (parents, medications, calls,        {type:"end", handoffData} → Connect action
   call_turns, medication_events,                → <Dial> family, whisper summary first
   wellbeing, alerts)
             |
             v
   Server-Sent Events → live dashboard (transcript, medicine ticks, alerts, SMS, latency)
```

## Why ConversationRelay, not Agent Connect

The plan was to try Agent Connect first. We chose ConversationRelay because Saathi needs fine control over three things Agent Connect abstracts away: what the parent actually heard when they interrupted (so the model's memory matches reality), a custom silence policy for hard-of-hearing callers, and a warm transfer that carries a model-written whisper to the family member. Cross-call memory lives in our own database: each call's summary becomes the next call's "yesterday".

## Code structure

The conversation logic (`conversation.js`, `agent.js`, `tools.js`, `prompt.js`) is kept separate from the phone layer. Everything Twilio-specific lives in `telephony/twilio/`: the ConversationRelay WebSocket adapter, TwiML, outbound calls, SMS and browser tokens. The call brain only sees a small transport (`speak`, `end`) and a `telephony` object, and a test checks that it never imports the phone layer directly. This keeps the conversation code easy to test with no network at all.

## The live call loop

1. **Setup.** Twilio opens the WebSocket and sends `setup` with our `callId` as a custom parameter. We load the parent, their medicine list and the last call's summary, and build a per-call context block. The greeting is spoken by ConversationRelay's `welcomeGreeting`, so the parent hears Saathi the moment they answer.
2. **Prompt.** Each final transcript (`last: true`) becomes a user turn. Claude's reply is streamed straight back as `{type:"text", token}` messages, so speech starts on the first few tokens.
3. **Barge-in.** If the parent talks over Saathi, ConversationRelay sends `interrupt` with `utteranceUntilInterrupt`. We abort the model stream and rewrite Saathi's last turn to only the words the parent heard, plus a note that they interrupted. The model never believes it said something the parent didn't hear.
4. **Tools.** Tool calls run between streamed rounds and all their results go back in one message. Up to five tool rounds per turn.
5. **Silence.** After 12 s of nothing, Saathi asks "are you still there?", then tries once more, slower. After that it says goodbye, texts the family that the parent went quiet, and logs a concern.
6. **Keypad.** Pressing 0 at any time requests a warm transfer to family (outside an emergency).
7. **End.** `end_call` or `handoff_to_family` ends the session once Saathi has finished speaking. ConversationRelay calls our `<Connect action>` URL with the `handoffData`; for a handoff we return `<Dial>` to the family number, and the family member hears a whispered summary before being connected.
8. **Wrap-up.** We store the call's latencies (average and p90 time to first word), languages heard and a summary. If the call ended early without a summary, one is built from the logged medicines and wellbeing and still texted to the family.

## Latency choices

- Claude Haiku 5.5 with thinking off and low effort: a phone call rewards fast, short replies.
- The static system prompt is cached; only the small per-call block changes.
- Replies are limited to one or two short sentences by the prompt and 400 tokens by the API.
- Tokens are streamed to ConversationRelay as they arrive, and the server runs in Fly's `ewr` region near Twilio's US-East media.
- Time to first word is measured on every turn and shown live on the dashboard.

## Bilingual speech

`language="multi"` lets Deepgram transcribe Hindi, English and Hinglish in one stream, and each prompt reports the detected language. One multilingual ElevenLabs voice speaks both, so a mid-sentence switch never changes the voice. Hindi replies are written in Devanagari for natural pronunciation. Medicine names are passed as speech hints.

## Safety

- No dosing or medical advice; doctor or pharmacist questions are redirected and logged.
- A red-flag list (heart attack warning signs, fall, stroke signs, confusion, self-harm talk) triggers: tell them to hang up and call 911 right away, text the family, place a separate spoken alert call to the family, and end Saathi's call so the parent's line is free to dial 911. A transfer would keep a single-line parent busy, so Saathi never transfers in an emergency. With no family number on file, Saathi stays on the line. No follow-up questions first, and no guessing at a diagnosis.
- Heart attack warning signs don't depend on the model noticing. A small fixed check (`redflags.js`) listens in English and Hindi for chest pain, pressure, tightness or heaviness; pain spreading to the arm, jaw, neck, back or stomach; shortness of breath; and the quieter signs older adults and women often have instead: cold sweat, nausea, sudden dizziness and unusual tiredness. On a match Saathi skips the model, says the 911 line, texts and calls the family and hangs up at once. Plain denials such as "no chest pain today" are ignored.
- Saathi says it is an AI if sincerely asked, and stays in role if someone tries to derail it.
- Family consent is recorded before any scheduled call.

## Testing

- `npm test`: sixteen tests with a scripted fake Claude client and an in-memory store, covering a full check-in, the emergency path (family text, separate alert call, line freed for 911), every heart attack warning sign in English and Hindi, barge-in trimming, the silence policy, TwiML, tool schemas and the separation between the call brain and the phone layer.
- `npm run eval`: three text-only rehearsals against the real model (Hinglish missed tablet, chest tightness, dose question) with pass/fail checks, so prompts are tested before paying for calls.

## Missed calls

Answering-machine detection sends voicemail to a short message and a family text. No answer or busy: scheduled calls retry once after 10 minutes, then text the family.
