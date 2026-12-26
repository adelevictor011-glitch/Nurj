// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as enhance } from '../api/enhance';
import { POST as execute } from '../api/execute';
import { POST as generate } from '../api/generate';
import { POST as guest } from '../api/guest/generate';

// Vercel can freeze a function once it replies, so every save must finish first.
const SAVES = ['model_usage', 'prompt_history', 'profiles'];
let saved: string[];
let saveFails: boolean;

const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

async function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input instanceof Request ? input.url : input);
  const method = init?.method ?? 'GET';
  if (url.includes('/chat/completions')) {
    const content = JSON.stringify({ title: 'T', prompt: 'P', enhanced_prompt: 'P', why_it_works: 'W', next_action: 'N', diagnosis: 'D', changes: [], subject: '', text: 'Hello' });
    return reply({ choices: [{ message: { content } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
  }
  if (url.includes('/auth/v1/user')) return reply({ id: '11111111-1111-4111-8111-111111111111', aud: 'authenticated', email: 'a@b.c' });
  if (url.includes('/rpc/ai_tokens_today')) return reply(0);
  if (url.includes('/rpc/')) return reply({ allowed: true, plan: 'free', used: 1, remaining: 1, limit: 2 });
  const table = SAVES.find((name) => url.includes(`/rest/v1/${name}`));
  if (table && method !== 'GET') {
    await new Promise((resolve) => setTimeout(resolve, 30));
    if (saveFails) throw new TypeError('fetch failed');
    saved.push(table);
    return reply(null, 201);
  }
  return reply({ id: 'run-1', plan: 'free', plan_expires_at: null });
}

const call = (body: unknown) => new Request('https://nurj.test/api', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token', 'x-real-ip': '1.2.3.4' },
  body: JSON.stringify(body),
});
const idea = { goal: 'Get buyers', business: 'Shoes', customer: 'Students', stage: 'launch', category: 'fashion' };

const cases: Array<[string, () => Promise<Response>, string[]]> = [
  ['generate', () => generate(call(idea)), ['model_usage', 'profiles', 'prompt_history']],
  ['guest generate', () => guest(call(idea)), ['model_usage']],
  ['enhance', () => enhance(call({ mode: 'enhance', prompt: 'Sell my shoes' })), ['model_usage', 'prompt_history']],
  ['channel', () => enhance(call({ mode: 'channel', text: 'Sell my shoes', channel: 'whatsapp_status' })), ['model_usage']],
  ['execute', () => execute(call({ prompt: 'Sell my shoes' })), ['model_usage']],
];

describe('AI endpoints save before they reply', () => {
  beforeEach(() => {
    saved = [];
    saveFails = false;
    vi.stubGlobal('fetch', fakeFetch);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const name of ['SUPABASE_SERVICE_ROLE_KEY', 'OPENAI_API_KEY', 'GUEST_IP_SALT']) vi.stubEnv(name, 'test');
    vi.stubEnv('SUPABASE_URL', 'https://db.test');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each(cases)('%s: every save is finished when the reply goes out', async (_name, run, expected) => {
    const response = await run();
    expect(response.status).toBe(200);
    expect([...saved].sort()).toEqual(expected);
  });

  it.each(cases)('%s: a failed save still gives the user their answer', async (_name, run) => {
    saveFails = true;
    expect((await run()).status).toBe(200);
  });
});
