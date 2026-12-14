// Storage layer. Uses Supabase when SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are set,
// otherwise an in-memory store (local dev, tests, and a safe fallback for demos).
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { config } from './config.js';

function memoryStore() {
  const t = { parents: [], medications: [], calls: [], call_turns: [], medication_events: [], wellbeing: [], alerts: [] };
  let seq = 1;
  const now = () => new Date().toISOString();
  return {
    kind: 'memory',
    async upsertParent(p) {
      let row = t.parents.find((r) => r.phone === p.phone);
      if (row) Object.assign(row, p);
      else { row = { id: randomUUID(), created_at: now(), ...p }; t.parents.push(row); }
      return row;
    },
    async getParentByPhone(phone) { return t.parents.find((r) => r.phone === phone) || null; },
    async getParent(id) { return t.parents.find((r) => r.id === id) || null; },
    async listParents() { return [...t.parents]; },
    async setMedications(parentId, meds) {
      t.medications = t.medications.filter((m) => m.parent_id !== parentId);
      for (const m of meds) t.medications.push({ id: randomUUID(), parent_id: parentId, active: true, ...m });
    },
    async getMedications(parentId) { return t.medications.filter((m) => m.parent_id === parentId && m.active); },
    async createCall(c) { const row = { id: randomUUID(), started_at: now(), status: 'queued', languages_used: [], ...c }; t.calls.push(row); return row; },
    async updateCall(id, patch) { const row = t.calls.find((r) => r.id === id); if (row) Object.assign(row, patch); return row; },
    async getCall(id) { return t.calls.find((r) => r.id === id) || null; },
    async getCallBySid(sid) { return t.calls.find((r) => r.call_sid === sid) || null; },
    async recentCalls(limit = 20) { return [...t.calls].sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, limit); },
    async lastCompletedCall(parentId, excludeId) {
      return [...t.calls].filter((c) => c.parent_id === parentId && c.id !== excludeId && c.summary)
        .sort((a, b) => b.started_at.localeCompare(a.started_at))[0] || null;
    },
    async addTurn(turn) { const row = { id: seq++, created_at: now(), ...turn }; t.call_turns.push(row); return row; },
    async getTurns(callId) { return t.call_turns.filter((r) => r.call_id === callId); },
    async addMedicationEvent(e) { const row = { id: seq++, created_at: now(), ...e }; t.medication_events.push(row); return row; },
    async getMedicationEvents(callId) { return t.medication_events.filter((r) => r.call_id === callId); },
    async addWellbeing(w) { const row = { id: seq++, created_at: now(), ...w }; t.wellbeing.push(row); return row; },
    async getWellbeing(callId) { return t.wellbeing.filter((r) => r.call_id === callId); },
    async addAlert(a) { const row = { id: seq++, created_at: now(), family_notified: false, handed_off: false, ...a }; t.alerts.push(row); return row; },
    async updateAlert(id, patch) { const row = t.alerts.find((r) => r.id === id); if (row) Object.assign(row, patch); return row; },
    async getAlerts(callId) { return t.alerts.filter((r) => r.call_id === callId); },
    async callsToday(parentId, sinceIso) { return t.calls.filter((c) => c.parent_id === parentId && c.started_at >= sinceIso); },
  };
}

function supabaseStore() {
  const sb = createClient(config.supabase.url, config.supabase.serviceKey, { auth: { persistSession: false } });
  const one = async (q) => { const { data, error } = await q; if (error) throw error; return data; };
  return {
    kind: 'supabase',
    upsertParent: (p) => one(sb.from('parents').upsert(p, { onConflict: 'phone' }).select().single()),
    getParentByPhone: (phone) => one(sb.from('parents').select().eq('phone', phone).maybeSingle()),
    getParent: (id) => one(sb.from('parents').select().eq('id', id).maybeSingle()),
    listParents: () => one(sb.from('parents').select()),
    async setMedications(parentId, meds) {
      await one(sb.from('medications').delete().eq('parent_id', parentId));
      if (meds.length) await one(sb.from('medications').insert(meds.map((m) => ({ parent_id: parentId, ...m }))));
    },
    getMedications: (parentId) => one(sb.from('medications').select().eq('parent_id', parentId).eq('active', true)),
    createCall: (c) => one(sb.from('calls').insert(c).select().single()),
    updateCall: (id, patch) => one(sb.from('calls').update(patch).eq('id', id).select().maybeSingle()),
    getCall: (id) => one(sb.from('calls').select().eq('id', id).maybeSingle()),
    getCallBySid: (sid) => one(sb.from('calls').select().eq('call_sid', sid).maybeSingle()),
    recentCalls: (limit = 20) => one(sb.from('calls').select().order('started_at', { ascending: false }).limit(limit)),
    lastCompletedCall: (parentId, excludeId) => one(sb.from('calls').select().eq('parent_id', parentId)
      .neq('id', excludeId).not('summary', 'is', null).order('started_at', { ascending: false }).limit(1).maybeSingle()),
    addTurn: (turn) => one(sb.from('call_turns').insert(turn).select().single()),
    getTurns: (callId) => one(sb.from('call_turns').select().eq('call_id', callId).order('id')),
    addMedicationEvent: (e) => one(sb.from('medication_events').insert(e).select().single()),
    getMedicationEvents: (callId) => one(sb.from('medication_events').select().eq('call_id', callId).order('id')),
    addWellbeing: (w) => one(sb.from('wellbeing').insert(w).select().single()),
    getWellbeing: (callId) => one(sb.from('wellbeing').select().eq('call_id', callId).order('id')),
    addAlert: (a) => one(sb.from('alerts').insert(a).select().single()),
    updateAlert: (id, patch) => one(sb.from('alerts').update(patch).eq('id', id).select().maybeSingle()),
    getAlerts: (callId) => one(sb.from('alerts').select().eq('call_id', callId).order('id')),
    callsToday: (parentId, sinceIso) => one(sb.from('calls').select().eq('parent_id', parentId).gte('started_at', sinceIso)),
  };
}

export const db = config.supabase.url && config.supabase.serviceKey ? supabaseStore() : memoryStore();
export const createMemoryStore = memoryStore;
