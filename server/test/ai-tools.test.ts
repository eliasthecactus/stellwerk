import { describe, expect, it } from 'vitest';
import { chatOpenAiCompatibleWith, type ChatTurn } from '../src/services/ai.js';

// A reasoning model in Foundry that takes function tools only on the Responses API.
const REFUSAL =
  "Function tools with reasoning_effort are not supported for sol in /v1/chat/completions. To use function tools, use /v1/responses or set reasoning_effort to 'none'.";
const tools = [
  { name: 'list_modules', description: 'Lists registers', inputSchema: { type: 'object', properties: {} } },
];
const ai = (model: string) =>
  ({ provider: 'foundry', model, apiKey: 'k', baseUrl: 'https://res.example', foundryApi: 'openai' }) as any;
const json = (status: number, body: object) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('tool requests to an OpenAI-compatible provider', () => {
  it('moves a model to the Responses API when it takes tools only there, and carries the conversation along', async () => {
    const sent: { url: string; body: any }[] = [];
    const reasoning = { type: 'reasoning', id: 'rs_1', encrypted_content: 'sealed', summary: [] };
    const call = { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'list_modules', arguments: '{}' };
    const send = (async (url: any, init: any) => {
      const body = JSON.parse(init.body);
      sent.push({ url: String(url), body });
      if (String(url).endsWith('/chat/completions')) return json(400, { error: { message: REFUSAL } });
      return body.input.some((i: any) => i.type === 'function_call_output')
        ? json(200, {
            status: 'completed',
            output: [
              {
                type: 'message',
                role: 'assistant',
                content: [{ type: 'output_text', text: 'There are 14 registers.' }],
              },
            ],
          })
        : json(200, { status: 'completed', output: [reasoning, call] });
    }) as typeof fetch;

    const turns: ChatTurn[] = [{ role: 'user', text: 'Which registers are there?' }];
    const first = await chatOpenAiCompatibleWith(send, 'You are the ISMS.', turns, tools, ai('sol'));
    expect(first.calls).toEqual([{ id: 'call_1', name: 'list_modules', args: {} }]);
    expect(sent.map((s) => s.url)).toEqual([
      'https://res.example/openai/v1/chat/completions',
      'https://res.example/openai/v1/responses',
    ]);
    expect(sent[1].body).toMatchObject({
      model: 'sol',
      instructions: 'You are the ISMS.',
      store: false,
      include: ['reasoning.encrypted_content'],
      input: [{ role: 'user', content: 'Which registers are there?' }],
      tools: [
        { type: 'function', name: 'list_modules', description: 'Lists registers', parameters: { type: 'object' } },
      ],
    });

    // The next turn goes straight to the Responses API, with the reasoning and the call given back before the result.
    turns.push(
      { role: 'assistant', text: first.text, calls: first.calls, raw: first.raw },
      { role: 'tool', results: [{ id: 'call_1', name: 'list_modules', content: '["risks"]' }] },
    );
    const second = await chatOpenAiCompatibleWith(send, 'You are the ISMS.', turns, tools, ai('sol'));
    expect(second).toMatchObject({ text: 'There are 14 registers.', calls: [] });
    expect(sent).toHaveLength(3);
    expect(sent[2].url).toBe('https://res.example/openai/v1/responses');
    expect(sent[2].body.input).toEqual([
      { role: 'user', content: 'Which registers are there?' },
      reasoning,
      call,
      { type: 'function_call_output', call_id: 'call_1', output: '["risks"]' },
    ]);
  });

  it('stays on chat completions for a model that answers there', async () => {
    const urls: string[] = [];
    const send = (async (url: any) => {
      urls.push(String(url));
      return json(200, {
        choices: [
          {
            message: {
              content: 'Hello',
              tool_calls: [{ id: 'c1', function: { name: 'list_modules', arguments: '{}' } }],
            },
          },
        ],
      });
    }) as typeof fetch;
    const reply = await chatOpenAiCompatibleWith(send, 'system', [{ role: 'user', text: 'Hi' }], tools, ai('plain'));
    expect(reply).toMatchObject({ text: 'Hello', calls: [{ id: 'c1', name: 'list_modules', args: {} }] });
    expect(urls).toEqual(['https://res.example/openai/v1/chat/completions']);
  });

  it('passes on what the provider said when it refuses for another reason, on either API', async () => {
    const schema = (async () =>
      json(400, { error: { message: "Invalid schema for function 'x': array schema missing items" } })) as typeof fetch;
    await expect(
      chatOpenAiCompatibleWith(schema, 'system', [{ role: 'user', text: 'Hi' }], tools, ai('other')),
    ).rejects.toThrow(/refused the request with tools for the model "other" \(400\): Invalid schema for function 'x'/);
    const both = (async (url: any) =>
      String(url).endsWith('/responses')
        ? json(404, { error: { message: 'Resource not found' } })
        : json(400, { error: { message: REFUSAL } })) as typeof fetch;
    await expect(
      chatOpenAiCompatibleWith(both, 'system', [{ role: 'user', text: 'Hi' }], tools, ai('nowhere')),
    ).rejects.toThrow(/answered with an error \(404\): Resource not found/);
  });
});
