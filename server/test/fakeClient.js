// A stand-in for the Anthropic client: replays scripted assistant turns as a stream.
export function fakeClient(script) {
  const calls = [];
  return {
    calls,
    messages: {
      stream(params) {
        calls.push(JSON.parse(JSON.stringify(params)));
        const content = script.shift() || [{ type: 'text', text: 'OK.' }];
        const hasTool = content.some((b) => b.type === 'tool_use');
        const events = [];
        content.forEach((b, i) => {
          if (b.type === 'text') {
            for (const piece of b.text.match(/.{1,8}/gs) || []) {
              events.push({ type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: piece } });
            }
          }
        });
        let aborted = false;
        return {
          abort() { aborted = true; },
          async *[Symbol.asyncIterator]() {
            for (const e of events) {
              if (aborted) throw new Error('aborted');
              await new Promise((r) => setTimeout(r, 1));
              yield e;
            }
          },
          async finalMessage() {
            return { role: 'assistant', content, stop_reason: hasTool ? 'tool_use' : 'end_turn' };
          },
        };
      },
    },
  };
}
