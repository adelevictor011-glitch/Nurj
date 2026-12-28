import { afterEach, describe, expect, it, vi } from 'vitest';
import { chargeRenewals } from '../api/cron/expiry-reminders';

// A tiny stand-in for the Supabase query builder: every chain resolves to the
// canned reply for its table, and inserts are recorded.
function fakeSupabase(pendingRenewals: number) {
  const inserts: string[] = [];
  const reply = (table: string, op: string) => {
    if (table === 'profiles' && op === 'select') return { data: [{ id: 'u1', display_name: 'Ada', plan: 'builder', plan_expires_at: new Date().toISOString() }], error: null };
    if (table === 'payment_authorizations') return { data: { authorization_code: 'AUTH_x', email: 'a@b.ng', last4: '4081' }, error: null };
    if (table === 'payments' && op === 'select') return { count: pendingRenewals, data: null, error: null };
    return { data: null, error: null };
  };
  const from = (table: string) => {
    let op = 'select';
    const chain: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'in', 'is', 'gt', 'lte', 'maybeSingle', 'update']) {
      chain[name] = (...args: unknown[]) => { if (name === 'update') op = 'update'; void args; return chain; };
    }
    chain.insert = () => { inserts.push(table); op = 'insert'; return chain; };
    chain.then = (resolve: (v: unknown) => unknown) => resolve(reply(table, op));
    return chain;
  };
  return { client: { from, rpc: async () => ({ data: { activated: true }, error: null }) }, inserts };
}

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('auto-renewal', () => {
  it('does not charge again while an earlier renewal charge is still pending', async () => {
    vi.stubEnv('PAYSTACK_SECRET_KEY', 'sk_test_x');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { client, inserts } = fakeSupabase(1);
    await chargeRenewals(client as never);
    expect(inserts).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('charges when nothing is pending', async () => {
    vi.stubEnv('PAYSTACK_SECRET_KEY', 'sk_test_x');
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ status: true, data: { status: 'success', amount: 1_000_000, currency: 'NGN', paid_at: null } })));
    vi.stubGlobal('fetch', fetchSpy);
    const { client, inserts } = fakeSupabase(0);
    const result = await chargeRenewals(client as never);
    expect(inserts).toEqual(['payments']);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ renewed: 1 });
  });
});
