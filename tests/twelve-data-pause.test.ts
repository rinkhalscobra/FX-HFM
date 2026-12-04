import { isTwelveDataUrl } from '../supabase/functions/_shared/twelve-data-pause.ts';

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

type Handler = (request: Request) => Response | Promise<Response>;

Deno.test('paused endpoints never access Auth, the database, or Twelve Data, including forced and scheduled actions', async () => {
  const originalServe = Deno.serve;
  const originalFetch = globalThis.fetch;
  const handlers: Handler[] = [];
  let fetches = 0;
  Deno.serve = ((handler: Handler) => {
    handlers.push(handler);
    return {};
  }) as unknown as typeof Deno.serve;
  globalThis.fetch = (() => {
    fetches++;
    throw new Error('No network request is permitted during the pause');
  }) as typeof fetch;
  try {
    // Import the actual deployed entry points, capturing their request handlers.
    await import('../supabase/functions/cfd-market-data/index.ts');
    await import('../supabase/functions/twelve-crypto-market-data/index.ts');
    await import('../supabase/functions/proxy-api/index.ts');
    assert(handlers.length === 3, 'All provider and proxy handlers must be tested');
    for (const handler of handlers.slice(0, 2)) {
      for (const action of ['sync_all', 'sync_selected', 'warm_history']) {
        const response = await handler(new Request('https://example.test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-cfd-sync-token': 'scheduled-token', Authorization: 'Bearer existing-session' },
          body: JSON.stringify({ action, symbol: 'BTCUSDT', instruments: [{ symbol: 'EUR/USD', type: 'forex' }], force: true }),
        }));
        const body = await response.json();
        assert(response.status === 200 && body.paused === true && body.updated === 0, 'Refresh must remain paused');
        assert(response.headers.get('Cache-Control') === 'no-store', 'Pause status must not be cached');
      }
      const preflight = await handler(new Request('https://example.test', { method: 'OPTIONS' }));
      assert(preflight.status === 200 && preflight.headers.get('Access-Control-Allow-Origin') === '*', 'Browser preflight must remain available');
    }
    for (const url of ['https://api.twelvedata.com/quote?symbol=BTC/USD', 'https://TWELVEDATA.COM./', 'https://ws.twelvedata.com/v1/quotes/price']) {
      const response = await handlers[2](new Request('https://example.test', {
        method: 'POST',
        body: JSON.stringify({ url }),
      }));
      assert(response.status === 403 && (await response.json()).paused === true, 'Proxy must not bypass the pause');
    }
    assert(fetches === 0, 'Paused requests must perform zero fetches');

    // Normal proxy targets remain available; automatic redirects cannot bypass
    // the provider block. Native fetch rejects redirects in this mode.
    globalThis.fetch = ((_url: string, options: RequestInit) => {
      assert(options.redirect === 'error', 'Proxy redirects must not bypass the provider block');
      return Promise.resolve(new Response(JSON.stringify({ value: 42 })));
    }) as typeof fetch;
    const normal = await handlers[2](new Request('https://example.test', {
      method: 'POST', body: JSON.stringify({ url: 'https://example.test/quote' }),
    }));
    assert(normal.status === 200 && (await normal.json()).value === 42, 'Other providers must remain available');
  } finally {
    Deno.serve = originalServe;
    globalThis.fetch = originalFetch;
  }
});

Deno.test('provider hostname matching includes subdomains and excludes unrelated providers', () => {
  assert(isTwelveDataUrl('https://api.twelvedata.com/quote'), 'API host must be blocked');
  assert(isTwelveDataUrl('wss://ws.twelvedata.com/v1/quotes/price'), 'WebSocket host must be blocked');
  assert(!isTwelveDataUrl('https://twelvedata.com.example.org/'), 'Unrelated hosts must not be matched');
  assert(!isTwelveDataUrl('https://example.org/twelvedata.com'), 'Paths must not determine provider identity');
});
