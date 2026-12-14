// One conversational turn with Claude, streamed straight into ConversationRelay.
// Text deltas go out as TTS tokens the moment they arrive; tool calls run between rounds.
import Anthropic from '@anthropic-ai/sdk';
import { config } from './config.js';
import { STATIC_PROMPT } from './prompt.js';
import { TOOL_DEFS, runTool } from './tools.js';

let defaultClient = null;
export function anthropic() {
  if (!defaultClient) defaultClient = new Anthropic();
  return defaultClient;
}

const MAX_TOOL_ROUNDS = 5;

/**
 * Runs Claude until it finishes speaking for this turn.
 * @param {object} s  session: { messages, contextBlock, toolCtx, client?, signal }
 * @param {(token:string)=>void} speak  called with each text delta
 * @returns {Promise<{text:string, firstTokenMs:number|null, aborted:boolean}>}
 */
export async function runTurn(s, speak) {
  const client = s.client || anthropic();
  const started = Date.now();
  let firstTokenMs = null;
  let spoken = '';

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    if (s.signal?.aborted) return { text: spoken, firstTokenMs, aborted: true };

    const stream = client.messages.stream({
      model: config.anthropicModel,
      max_tokens: config.maxReplyTokens,
      // Latency matters more than deliberation on a phone call: short replies, no thinking.
      thinking: { type: 'disabled' },
      output_config: { effort: 'low' },
      system: [
        { type: 'text', text: STATIC_PROMPT, cache_control: { type: 'ephemeral' } },
        { type: 'text', text: s.contextBlock },
      ],
      tools: TOOL_DEFS,
      messages: s.messages,
    });

    const onAbort = () => stream.abort();
    s.signal?.addEventListener('abort', onAbort, { once: true });

    let message;
    try {
      for await (const event of stream) {
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
          if (firstTokenMs === null) firstTokenMs = Date.now() - started;
          spoken += event.delta.text;
          speak(event.delta.text);
        }
      }
      message = await stream.finalMessage();
    } catch (err) {
      if (s.signal?.aborted) return { text: spoken, firstTokenMs, aborted: true };
      throw err;
    } finally {
      s.signal?.removeEventListener('abort', onAbort);
    }

    if (message.stop_reason === 'refusal') {
      s.messages.push({ role: 'assistant', content: 'I am sorry, I cannot help with that. Shall we continue with your check-in?' });
      speak(' I am sorry, I cannot help with that. Shall we continue with your check-in?');
      return { text: spoken, firstTokenMs, aborted: false };
    }

    s.messages.push({ role: 'assistant', content: message.content });

    const toolUses = message.content.filter((b) => b.type === 'tool_use');
    if (message.stop_reason !== 'tool_use' || toolUses.length === 0) {
      return { text: spoken, firstTokenMs, aborted: false };
    }

    const results = [];
    for (const tu of toolUses) {
      let content;
      let isError = false;
      try {
        content = await runTool(tu.name, tu.input, s.toolCtx);
      } catch (err) {
        console.error('[tool]', tu.name, err);
        content = `Tool failed: ${err.message}`;
        isError = true;
      }
      results.push({ type: 'tool_result', tool_use_id: tu.id, content, is_error: isError });
    }
    // All results for one assistant message go back in a single user message.
    s.messages.push({ role: 'user', content: results });

    // end_call with nothing more to say: stop here.
    if (s.toolCtx.pendingEnd?.kind === 'end' && toolUses.every((t) => t.name === 'end_call')) {
      return { text: spoken, firstTokenMs, aborted: false };
    }
  }
  return { text: spoken, firstTokenMs, aborted: false };
}
