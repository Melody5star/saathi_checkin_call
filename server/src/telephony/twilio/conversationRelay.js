// Twilio ConversationRelay adapter: maps the ConversationRelay WebSocket protocol
// (setup / prompt / interrupt / dtmf in; text / end out) onto the call brain.
import { CallSession } from '../../conversation.js';

export function conversationRelayTransport(ws) {
  const send = (obj) => { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); };
  return {
    speak: (token, last) => send({ type: 'text', token, last }),
    // ConversationRelay ends the session and posts handoffData to the <Connect action> URL.
    end: (data) => send({ type: 'end', handoffData: JSON.stringify(data) }),
  };
}

export function attachConversationRelay(wss, deps) {
  wss.on('connection', (ws) => {
    const session = new CallSession(conversationRelayTransport(ws), deps);
    const log = (e) => console.error('[relay]', e);
    ws.on('message', (data) => {
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { return; }
      switch (msg.type) {
        case 'setup':
          session.ready = session.start({ callId: msg.customParameters?.callId, providerCallId: msg.callSid }).catch(log);
          break;
        case 'prompt':
          if (msg.last) session.userSaid({ text: msg.voicePrompt, lang: msg.lang }).catch(log);
          break;
        case 'interrupt':
          session.interrupted({ heard: msg.utteranceUntilInterrupt });
          break;
        case 'dtmf':
          session.keyPressed(msg.digit).catch(log);
          break;
        case 'error':
          console.error('[relay] twilio error', msg.description);
          session.emit('error', { description: msg.description });
          break;
        default:
          break;
      }
    });
    ws.on('close', () => { Promise.resolve(session.ready).then(() => session.close()).catch(log); });
  });
}
