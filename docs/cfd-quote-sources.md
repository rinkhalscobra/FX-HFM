# CFD quotes

## Provider paused

Twelve Data is paused across CFD and crypto markets. `TWELVE_DATA_PAUSED` in
`src/config/marketData.ts` is shared by the frontend and Edge Functions. The two
provider endpoints return `{ success: true, paused: true, updated: 0 }` before
reading credentials, authenticating, claiming leases, writing data, or making
network requests. This also blocks forced refreshes, scheduled syncs, chart
warming, and requests from older browser tabs. The generic `proxy-api` blocks
Twelve Data hosts and rejects redirects while paused.

Migration `20261204120000_pause_twelve_data.sql` disables the quote, chart-warming,
and history-pruning cron jobs using `cron.alter_job(active := false)`. Job
definitions, cached quotes/history, and the `TWELVE_DATA_API_KEY` secret are
preserved. The browser can display stored data once, but stops quote-refresh
requests, polling and market-data Realtime subscriptions. Existing freshness
checks continue to reject stale prices for trading.

The provider endpoints and cron pause were applied to the connected project on
2026-12-04. Resuming requires an explicit change to the shared flag, redeploying
the frontend and all three affected functions, and reactivating the five named
cron jobs. Nothing resumes automatically.

## Normal operation when resumed

Twelve Data is the sole provider for displayed CFD prices, charts, and order
execution. The `cfd-market-data` Edge Function stores provider prices and their
source timestamps in `cfd_market_quotes`; the browser reads those rows through
Supabase. API credentials remain in Edge Function secrets.

The catalog cron fetches supported instruments every four minutes. While a CFD
workspace is open, its selected market requests a refresh every minute. The
database refresh lease is anchored to the **start** of each request, with five
seconds of scheduling room, so a one-minute timer does not miss every second
tick. Source timestamps, rather than database write times, determine freshness.

The selected CFD quote can be used for orders while its source timestamp is
less than three minutes old. The order form, Edge Function, and database
processing guard use the same limit. Older prices remain visible for reference
and cannot execute new orders. The three-minute window accounts for Twelve
Data's minute-bar timestamp and normal request scheduling; it does not turn a
stale provider response into a current quote.

For diagnostics, compare `timestamp` and `updated_at` in `cfd_market_quotes`,
then inspect `cfd_quote_sync_runs` and `cfd_quote_refresh_state`. A recent
`updated_at` with an old `timestamp` means Twelve Data returned an old source
quote; repeated missing cron runs point to scheduling or lease trouble.
