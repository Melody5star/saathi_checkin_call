# Demo video: script and shot list (under 3:00)

Rules from the plan: a live call in the first 15 seconds, write the script first, cut setup, loading and dead air, and keep the personal story in the written description, not the video.

## Before recording

- Deploy, then make 3 or 4 practice calls so you know the timing.
- Use two phones: phone A is "Kamla-ji" (you, or a family member who speaks Hindi), phone B is "the daughter", which gets the alert text and the separate alert call.
- Screen-record the demo page in one window while the call plays on speaker. Turn on captions in your editor (Hindi lines with English subtitles).
- Keep the browser zoom at 125% so the dashboard is readable on YouTube.

## Script

| Time | On screen | Audio |
| --- | --- | --- |
| 0:00–0:15 | **Cold open.** Phone A ringing, then the dashboard as the transcript starts. | Saathi: "नमस्ते Kamla-ji, मैं साथी बोल रही हूँ… आज आप कैसे हैं?" Kamla-ji: "Arre, theek hoon, but I forgot my BP tablet… wait—" (she interrupts). Saathi stops at once and answers her. |
| 0:15–0:35 | **The problem.** Simple title cards over soft footage of an older parent at home. | Voice-over: "Millions of elderly parents live near their children in the US. Most won't use an app. Their children worry all day at work. So we used the one interface every grandparent already knows: a phone call." |
| 0:35–1:20 | **A full check-in, split screen.** Left: the call with captions. Right: the dashboard ticking medicines (❌ Amlodipine, ✅ Metformin), sleep, mood, knee pain. Highlight a mid-sentence Hindi to English switch. End on phone B buzzing with the family text, and the text shown on the dashboard. | The call itself, trimmed. Voice-over is only needed for one line: "It follows her between Hindi and English, even mid-sentence." |
| 1:20–1:55 | **The red flag.** Second call, persona Raj-ji. | Raj-ji: "My chest feels tight and heavy." Saathi, calm: "If this is an emergency, please hang up and call 9 1 1 right now. I'm letting Arjun know and connecting you to him." Dashboard shows the red Urgent banner and the alert text. Phone B rings; the family member hears the whisper, then is connected. |
| 1:55–2:30 | **How it's built.** The architecture diagram from docs/ARCHITECTURE.md, then the latency number on the dashboard. | "Twilio ConversationRelay handles speech in both languages and lets her interrupt. Claude Haiku streams each reply and uses tools to log medicines, raise alerts and text the family. Programmable Voice places the calls, including a separate alert call to the family in an emergency, and Supabase gives Saathi tomorrow's memory. First words arrive in about ___ milliseconds." (fill in from the dashboard) |
| 2:30–2:55 | **Try it yourself.** The demo page with persona cards, the "Talk in this browser" button and the phone number. | "Pick a persona. Interrupt it. Switch languages. Go quiet. Be difficult. It can take it." |
| 2:55–3:00 | **Close.** Saathi logo. | "Saathi. Because a call from someone who cares shouldn't depend on how busy you are." |

## Shot list

1. Phone A ringing on a table (real phone, 3 seconds).
2. Screen recording: full Kamla-ji check-in with the dashboard visible.
3. Close-up: phone B receiving the family text.
4. Screen recording: Raj-ji red-flag call with the Urgent banner.
5. Phone B ringing, answered, whisper audible.
6. Architecture diagram (screenshot of docs/ARCHITECTURE.md or a cleaner slide).
7. Demo page hero and persona cards.
8. Logo end card.

Upload to YouTube as Public (or Unlisted if Devpost allows it; check the rules page), under 3:00, and paste the link into Devpost.
