# multi-exchange-session-vwap-cli

Install v0.1.0 with npm on Node.js 20+ or run the CLI with npx.

```sh
npm install multi-exchange-session-vwap-cli
npx multi-exchange-session-vwap-cli --help
npx multi-exchange-session-vwap-cli vwap --symbol BTC/USDT
```

**Hyperliquid fee disclosure.** On a live order, `@siebly/hyperliquid-api` attempts to set referral code **SIEBLY**. It checks for a **0.1% builder-fee approval** and can request that approval in the background when given a main-wallet key. Only the main wallet can grant approval. The SDK includes the builder after confirming approval. Keyless reads and dry runs require no signing.

To install from GitHub instead, use the following command. The source install builds TypeScript during `prepare`.

```sh
npm install github:LostInSpacexoxo/multi-exchange-session-vwap-cli
```

## CLI

`exchanges` and `--help` work offline. All analytics use public requests without credentials. A missing `--exchanges` means all ten venues. Choose one data source per run to avoid counting the same trades twice.

```sh
npx multi-exchange-session-vwap-cli exchanges
npx multi-exchange-session-vwap-cli vwap --symbol BTC/USDT --exchanges all --session utc-day --interval 15m --limit 100 --bands 1,2 --format table
npx multi-exchange-session-vwap-cli vwap --symbol ETH/USDT --session london --anchor high --format csv
npx multi-exchange-session-vwap-cli vwap --symbol BTC/USDT --anchor 2026-12-26T00:00:00Z --interval 1h --limit 200 --format json
npx multi-exchange-session-vwap-cli vwap --symbol BTC/USDT --exchanges kraken,coinbase --source trades
npx multi-exchange-session-vwap-cli vwap --symbol BTC/USDT --exchanges bybit,hyperliquid --market perp --session 22:00-03:00 --anchor low
npx multi-exchange-session-vwap-cli compare --symbol BTC/USDT --exchanges binance,bybit --session utc-day
```

`compare` ranks venues by VWAP and shows their offsets from the composite. Example with four illustrative candles per venue, rounded for display by the CLI.

```text
exchange   symbol   market  count  volume  current   vwap        bps          z             sigma       vsCompositeBps
binance    BTCUSDT  spot    4      55      94000     94079.0909  -8.40685303  -0.620542714  127.454416  -0.398584903
bybit      BTCUSDT  spot    4      33      94010     94089.0909  -8.40595954  -0.620542714  127.454416  0.664308171
composite  -        -       8      88      94003.75  94082.8409  -8.40651795  -0.620095543  127.546327  0
VWAP dispersion: 5 (0.531439476 bps)
```

### Windows and weighting

| Session | Fixed UTC start | Exclusive end |
| --- | --- | --- |
| `utc-day` (default) | 00:00 | Next midnight |
| `asia` | 00:00 | 08:00 |
| `london` | 07:00 | 16:00 |
| `ny` | 13:00 | 22:00 |
| `HH:MM-HH:MM` | First time | Second time, wrapping overnight |

The most recently started session applies, with no DST adjustment. ISO anchors require a time zone and replace the session with the period from that instant through now. A `high` or `low` anchor starts at the first occurrence of that extreme in each venue's sampled session, including the extreme bar. A candle belongs to a window by its opening timestamp. The latest candle may still be forming.

- The CLI requests up to `--limit` recent samples per venue (1–300, default 100). Candle intervals are `1m`, `5m`, `15m` (default), `30m`, `1h` and `4h`. Trade feeds and exchange limits can return fewer samples. There is no automatic backfill. Increase the limit or interval for earlier anchors. Use `analyze` with your own history for longer windows.
- JSON includes the window, sample counts and first/last included times in epoch milliseconds. `partial` flags feeds starting late by at least one candle interval or after the window start for trades. It cannot detect every missing sample. `failed` identifies unavailable venues and `excluded` identifies empty windows. The CLI warns on stderr and fails if no venue contributes.
- Prices are individual executions or candle HLC3, calculated as (high + low + close) / 3. Base volume weights each observation. Zero volume is skipped. VWAP is Σ(volume × price) / Σvolume. Population variance is Σ(volume × (price − VWAP)²) / Σvolume. Bands default to VWAP ± 1, 2 and 3 population standard deviations.
- The latest observed trade or close through now is the current price, even after the session closes. Distance in basis points is 10,000 × (current − VWAP) / VWAP. The z-score divides the difference by σ and is null when σ is zero.
- The composite pools the selected observations. Session volumes weight the latest venue prices. Dispersion is the unweighted population standard deviation of venue VWAPs, also expressed in bps of their arithmetic mean.

### SDKs and markets

The CLI uses Siebly SDK REST methods for market data, instrument rules and signed orders. Typed requests and responses keep venue-specific fields explicit. The SDKs handle signing and provide WebSocket reconnect logic for streaming clients. This CLI takes REST snapshots. It preserves the SDKs' broker IDs, referral logic and channel headers.

| CLI name | npm | GitHub | Default BTC symbol | Other reads |
| --- | --- | --- | --- | --- |
| gateio | [gateio-api](https://www.npmjs.com/package/gateio-api) | [source](https://github.com/sieblyio/gateio-api) | BTC_USDT | perp |
| kucoin | [kucoin-api](https://www.npmjs.com/package/kucoin-api) | [source](https://github.com/sieblyio/kucoin-api) | BTC-USDT | perp |
| coinbase | [coinbase-api](https://www.npmjs.com/package/coinbase-api) | [source](https://github.com/sieblyio/coinbase-api) | BTC-USD | spot only |
| hyperliquid | [@siebly/hyperliquid-api](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [source](https://github.com/sieblyio/hyperliquid-api) | BTC (perp) | spot via metadata |
| kraken | [@siebly/kraken-api](https://www.npmjs.com/package/@siebly/kraken-api) | [source](https://github.com/sieblyio/kraken-api) | XBTUSD | perp |
| htx | [@siebly/htx-api](https://www.npmjs.com/package/@siebly/htx-api) | [source](https://github.com/sieblyio/htx-api) | btcusdt | perp |
| binance | [binance](https://www.npmjs.com/package/binance) | [source](https://github.com/sieblyio/binance) | BTCUSDT | perp |
| bybit | [bybit-api](https://www.npmjs.com/package/bybit-api) | [source](https://github.com/sieblyio/bybit-api) | BTCUSDT | perp |
| okx | [okx-api](https://www.npmjs.com/package/okx-api) | [source](https://github.com/sieblyio/okx-api) | BTC-USDT | perp |
| bitget | [bitget-api](https://www.npmjs.com/package/bitget-api) | [source](https://github.com/sieblyio/bitget-api) | BTCUSDT | perp |

Use `BASE/USDT`, `BASE/USD` or `BASE/USDC`. Coinbase and Kraken map to USD, and Hyperliquid uses the base coin for perpetuals and USDC pairs for spot (UBTC for BTC). Other perpetual adapters use linear USDT contracts. Contract counts are converted using venue size metadata where needed. Quote amounts assume USD, USDC and USDT parity without FX conversion. Spot and perp prices may differ. Use `--market spot` or `--market perp` to restrict the comparison.

## Limit order planner

```sh
npx multi-exchange-session-vwap-cli plan --symbol BTC/USDT --exchange binance --notional-usd 90 --orders 3 --side buy
```

Illustrative output using the Binance example above.

```text
mode     exchange  symbol   market  side  level  price     size     notional
DRY-RUN  binance   BTCUSDT  spot    buy   0      94079.09  0.00031  29.1645179
DRY-RUN  binance   BTCUSDT  spot    buy   -1     93951.63  0.00031  29.1250053
DRY-RUN  binance   BTCUSDT  spot    buy   -2     93824.18  0.00031  29.0854958
```

The planner uses the default market in the table. It buys at or below VWAP and sells above VWAP unless you specify `--side buy|sell`. The ladder starts at VWAP, then moves one and two σ down for buys or up for sells. It rounds buys down and sells up to the tick, merges duplicate levels, skips nonpositive prices and rounds quantities down to lot size. Venue minimums can require fewer orders.

**Dry run is the default.** Adding `--live` recomputes the plan and submits real limit orders with environment credentials. The maximum is **3 orders and USD 100 combined limit notional per invocation**, excluding fees. Limit orders may fill immediately. Hyperliquid perpetuals can open leveraged positions. Submission stops on the first unconfirmed order. Earlier orders stay active. Check venue state before retrying.

Supply credentials only in the environment. For each venue except Hyperliquid use the uppercase CLI name followed by `_API_KEY` and `_API_SECRET`. Coinbase uses its signing key in PEM format. KuCoin, OKX and Bitget also need `_API_PASSPHRASE`. HTX needs `HTX_ACCOUNT_ID`. Hyperliquid uses `HYPERLIQUID_PRIVATE_KEY`. Disable SDK tracing and Node debug output for live orders. No telemetry or postinstall scripts are included.

## ESM library

```js
import { calculateVwap, report, plan } from "multi-exchange-session-vwap-cli";

const stats = calculateVwap([
  { time: 0, price: 100, volume: 1 },
  { time: 1000, price: 104, volume: 3 },
]);
console.log(stats.vwap, stats.variance); // 103 3

const symbol = "BTC/USDT";
const result = await report({
  symbol, exchanges: ["binance", "bybit"], session: "asia", bands: [1, 2],
});
console.log(result.composite.vwap, result.partial);
const preview = await plan({ symbol, exchange: "binance", notionalUsd: 90 });
console.log(preview.orders);
```

`fetchMarket(exchange, query)` returns normalized samples for one venue. `analyze(series, options)` accepts arrays of `{exchange, symbol, market, samples}` and supports a fixed `now` in milliseconds. Use `buildOrders(metrics, rules, options)` for offline rounding. Only `plan` with `live: true` and the required environment variables can submit orders.

## Development

```sh
npm ci
npm run typecheck
npm run lint
npm run build
npm test
npm run verify:package
```

Offline tests intercept SDK requests, including signed requests with ephemeral test material. Package verification uses npm and tar to check files, install a temporary copy, and smoke-test help and ESM import. `npm run test:live` fails closed by default. `RUN_LIVE_TESTS=1 npm run test:live` contacts all ten venues for public candles and trades with no credentials or orders. Venue availability and regional restrictions can affect these tests.

[MIT license](LICENSE)
