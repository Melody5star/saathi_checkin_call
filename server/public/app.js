const $ = (s) => document.querySelector(s);
let persona = 'kamla';
let medNames = [];
const firstTokens = [];

async function loadPersonas() {
  const list = await fetch('/api/personas').then((r) => r.json());
  const box = $('#personas');
  for (const p of list) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'persona'; b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(p.key === persona));
    b.innerHTML = `<strong></strong><span></span>`;
    b.querySelector('strong').textContent = p.title;
    b.querySelector('span').textContent = p.card;
    b.onclick = () => { persona = p.key; box.querySelectorAll('.persona').forEach((x) => x.setAttribute('aria-checked', String(x === b))); };
    box.appendChild(b);
  }
}

function addTurn(speaker, text, meta = '') {
  const li = document.createElement('li');
  li.className = speaker;
  li.textContent = text;
  if (meta) { const m = document.createElement('small'); m.textContent = meta; li.appendChild(m); }
  $('#transcript').appendChild(li);
  li.scrollIntoView({ block: 'end', behavior: 'smooth' });
}

function renderMeds(list) {
  medNames = list.map((m) => m.name);
  $('#meds').innerHTML = '';
  for (const m of list) {
    const li = document.createElement('li');
    li.dataset.name = m.name;
    li.innerHTML = '<span class="s">○</span><span class="n"></span>';
    li.querySelector('.n').textContent = `${m.name}${m.schedule ? ' · ' + m.schedule : ''}`;
    $('#meds').appendChild(li);
  }
}

function markMed(name, status, note) {
  const icon = { taken: '✅', not_taken: '❌', unsure: '❓' }[status] || '•';
  const key = name.toLowerCase().split(' ')[0];
  let li = [...$('#meds').children].find((x) => x.dataset.name.toLowerCase().startsWith(key));
  if (!li) { li = document.createElement('li'); li.dataset.name = name; li.innerHTML = '<span class="s"></span><span class="n"></span>'; li.querySelector('.n').textContent = name; $('#meds').appendChild(li); }
  li.querySelector('.s').textContent = icon;
  if (note) li.title = note;
}

function setWellbeing(w) {
  const dds = $('#wellbeing').querySelectorAll('dd');
  [w.sleep, w.food, w.mood, w.pain].forEach((v, i) => { dds[i].textContent = v || '–'; });
}

function showAlert(a) {
  const el = $('#alertBanner');
  el.hidden = false;
  el.className = 'alert ' + (a.severity === 'urgent' ? '' : 'concern');
  el.textContent = `${a.severity === 'urgent' ? '🚨 Urgent' : '⚠️ Concern'}: ${a.reason}`;
}

function setStatus(s) {
  const el = $('#callStatus');
  el.textContent = s;
  el.className = 'pill ' + (s === 'in-progress' ? 'on' : ['completed', 'handed-off', 'no-answer', 'voicemail', 'failed'].includes(s) ? 'end' : '');
}

function median(a) { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; }

async function watch(callId) {
  $('#live').hidden = false;
  history.replaceState(null, '', `?call=${callId}`);
  const data = await fetch(`/api/calls/${callId}`).then((r) => r.json());
  renderMeds(data.medications || []);
  setStatus(data.call?.status || 'ringing');
  const es = new EventSource(`/api/calls/${callId}/events`);
  es.onmessage = (e) => {
    const ev = JSON.parse(e.data);
    switch (ev.type) {
      case 'status': setStatus(ev.status); break;
      case 'turn':
        addTurn(ev.speaker, ev.text, ev.firstTokenMs ? `${ev.firstTokenMs} ms` : ev.lang ? ev.lang : '');
        if (ev.firstTokenMs) { firstTokens.push(ev.firstTokenMs); $('#lat').textContent = median(firstTokens); }
        break;
      case 'interrupt': addTurn('system', `↩ interrupted${ev.heard ? ` after "${ev.heard}"` : ''}`); break;
      case 'medication': markMed(ev.medication, ev.status, ev.note); break;
      case 'wellbeing': setWellbeing(ev); break;
      case 'alert': showAlert(ev); $('#sms').textContent = ev.sms; $('#sms').classList.remove('muted'); break;
      case 'summary': $('#sms').textContent = ev.sms; $('#sms').classList.remove('muted'); break;
      case 'handoff': addTurn('system', '📞 Warm transfer to family'); break;
      case 'family_call': addTurn('system', '🚨 Calling family with an emergency alert'); break;
      case 'ended':
        setStatus(ev.status);
        if (ev.languages?.length) $('#langs').textContent = `Languages heard: ${ev.languages.join(', ')}`;
        if (ev.avgFirstTokenMs && !firstTokens.length) $('#lat').textContent = ev.avgFirstTokenMs;
        break;
      default: break;
    }
  };
}

$('#callForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  if (!f.phone.value.trim()) { $('#formMsg').className = 'msg err'; $('#formMsg').textContent = 'Please enter your phone number.'; return; }
  const btn = $('#callBtn'); const msg = $('#formMsg');
  btn.disabled = true; msg.className = 'msg'; msg.textContent = 'Dialling…';
  try {
    const r = await fetch('/api/call', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: f.phone.value, familyPhone: f.familyPhone.value || undefined, persona, consent: f.consent.checked }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'Something went wrong.');
    msg.textContent = 'Your phone should ring in a few seconds.';
    $('#transcript').innerHTML = ''; firstTokens.length = 0; $('#alertBanner').hidden = true;
    watch(j.callId);
  } catch (err) { msg.className = 'msg err'; msg.textContent = err.message; }
  finally { setTimeout(() => { btn.disabled = false; }, 4000); }
});

// Talk in the browser (Twilio Voice JavaScript SDK). Cheaper than a phone call and no number needed.
let device = null;
let browserCall = null;
$('#browserBtn').addEventListener('click', async () => {
  const f = $('#callForm'); const msg = $('#formMsg');
  if (!f.consent.checked) { msg.className = 'msg err'; msg.textContent = 'Please tick the agreement box first.'; return; }
  if (!window.Twilio?.Device) { msg.className = 'msg err'; msg.textContent = 'The browser calling library did not load.'; return; }
  msg.className = 'msg'; msg.textContent = 'Connecting… allow the microphone when asked.';
  try {
    const r = await fetch('/api/browser-call', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ persona, familyPhone: f.familyPhone.value || undefined, consent: true }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'Something went wrong.');
    device?.destroy();
    device = new window.Twilio.Device(j.token, { codecPreferences: ['opus', 'pcmu'] });
    $('#transcript').innerHTML = ''; firstTokens.length = 0; $('#alertBanner').hidden = true;
    watch(j.callId);
    browserCall = await device.connect({ params: { callId: j.callId } });
    $('#hangupBtn').hidden = false;
    msg.textContent = 'Connected. Start talking.';
    browserCall.on('disconnect', () => { $('#hangupBtn').hidden = true; msg.textContent = 'Call ended.'; });
  } catch (err) { msg.className = 'msg err'; msg.textContent = err.message; }
});
$('#hangupBtn').addEventListener('click', () => browserCall?.disconnect());

loadPersonas();
fetch('/health').then((r) => r.json()).then((h) => {
  if (h.inboundNumber) $('#inboundNumber').textContent = h.inboundNumber;
  if (h.browserCalls) $('#browserBtn').hidden = false;
}).catch(() => {});
const existing = new URLSearchParams(location.search).get('call');
if (existing) watch(existing);
