// In-process event bus. The live dashboard subscribes per call over Server-Sent Events.
import { EventEmitter } from 'node:events';

const bus = new EventEmitter();
bus.setMaxListeners(500);
const recent = new Map(); // callId -> last 200 events, so a late-opening dashboard can catch up

export function emit(callId, type, data = {}) {
  const evt = { type, at: new Date().toISOString(), ...data };
  const list = recent.get(callId) || [];
  list.push(evt);
  if (list.length > 200) list.shift();
  recent.set(callId, list);
  bus.emit(callId, evt);
  bus.emit('*', { callId, ...evt });
}

export function subscribe(callId, fn) {
  for (const e of recent.get(callId) || []) fn(e);
  bus.on(callId, fn);
  return () => bus.off(callId, fn);
}

export function subscribeAll(fn) {
  bus.on('*', fn);
  return () => bus.off('*', fn);
}
