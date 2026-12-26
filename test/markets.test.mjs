import { test, after } from "node:test";
import assert from "node:assert/strict";
import nock from "nock";
import { exchanges, fetchMarket, report, instrument } from "../dist/index.js";
nock.disableNetConnect();
after(() => nock.cleanAll());
const symbol = "BTC/USDT";
const time = Date.UTC(2026, 11, 26);
const seconds = time / 1000;
const row = [time, "98", "110", "90", "100", "4"];
const bar = { open: 98, high: 110, low: 90, close: 100 };
const trade = { time, price: 100, size: 4 };
const bybit = (list) => ({ retCode: 0, result: { list } });
const kucoin = (data) => ({ code: "200000", data });
const kraken = (data) => ({ error: [], result: { last: 1, XXBTZUSD: data } });
const htx = (data) => ({ status: "ok", data });
const bitget = (data) => ({ code: "00000", data });
const okx = (data) => ({ code: "0", msg: "", data });
const fixtures = {
  binance: [[row], [{ ...trade, qty: 4 }]],
  bybit: [bybit([row]), bybit([trade])],
  kucoin: [
    kucoin([[seconds, 98, 100, 110, 90, 4, 400]]),
    kucoin([{ ...trade, time: time * 1e6 }]),
  ],
  gateio: [
    [[seconds, 400, 100, 110, 90, 98, 4, true]],
    [{ create_time_ms: time, price: 100, amount: 4 }],
  ],
  coinbase: [
    { candles: [{ ...bar, start: seconds, volume: 4 }] },
    { trades: [{ ...trade, time: new Date(time).toISOString() }] },
  ],
  hyperliquid: [
    [{ t: time, o: 98, h: 110, l: 90, c: 100, v: 4 }],
    [{ time, px: 100, sz: 4 }],
  ],
  kraken: [
    kraken([[seconds, 98, 110, 90, 100, 99, 4, 3]]),
    kraken([[100, 4, seconds]]),
  ],
  htx: [
    htx([{ ...bar, id: seconds, amount: 4, vol: 400 }]),
    htx([{ data: [{ ts: time, amount: 4, price: 100 }] }]),
  ],
  okx: [okx([row]), okx([{ ts: time, px: 100, sz: 4 }])],
  bitget: [bitget([row]), bitget([{ ts: time, ...trade }])],
};
function mock(exchange, body) {
  const scope = nock(/https:\/\/.*/);
  return scope[exchange === "hyperliquid" ? "post" : "get"](/.*/).reply(
    function () {
      for (const key of Object.keys(this.req.headers))
        assert.doesNotMatch(key, /authorization|api[-_]?key|signature/i);
      return [200, body];
    },
  );
}
for (const exchange of exchanges) {
  for (const [index, source] of ["candles", "trades"].entries()) {
    test(exchange + " public " + source, async () => {
      if (exchange === "hyperliquid" && !index) {
        for (const body of [
          [{ universe: [{ name: "BTC", szDecimals: 5 }] }],
          { tokens: [], universe: [] },
          [null],
        ])
          mock(exchange, body);
      }
      const scope = mock(exchange, fixtures[exchange][index]);
      const result = await fetchMarket(exchange, { symbol, source });
      assert.deepEqual(result.samples, [
        { time, volume: 4, ...(index ? { price: 100 } : bar) },
      ]);
      scope.done();
    });
  }
}
test("perp notation, spot-only venues and flagged failures", async () => {
  assert.equal(instrument("kucoin", symbol, "perp").symbol, "XBTUSDTM");
  assert.equal(instrument("okx", symbol, "perp").symbol, "BTC-USDT-SWAP");
  assert.throws(() => instrument("coinbase", symbol, "perp"));
  mock("binance", [row]);
  const result = await report({
    symbol,
    market: "perp",
    exchanges: ["binance", "coinbase"],
    now: time,
  });
  assert.deepEqual(result.failed, ["coinbase"]);
  assert.equal(result.composite.vwap, 100);
});
test("Gate futures contracts are converted to base units", async () => {
  mock("gateio", { quanto_multiplier: "0.001" });
  mock("gateio", [{ price: 100, size: -2000, create_time_ms: time }]);
  const result = await fetchMarket("gateio", {
    symbol,
    market: "perp",
    source: "trades",
  });
  assert.equal(result.samples[0].volume, 2);
});
test("short history is identified for ISO anchors", async () => {
  mock("binance", [row]);
  const result = await report({
    symbol,
    exchanges: ["binance"],
    now: time + 1000,
    anchor: new Date(time - 3600000).toISOString(),
  });
  assert.deepEqual(result.partial, ["binance"]);
});
test("unsupported and malformed responses cannot poison a valid venue", async () => {
  nock(/https:\/\/.*/)
    .get(/klines/)
    .reply(200, [row]);
  nock(/https:\/\/.*/)
    .get(/kline/)
    .reply(200, bybit([[time, 1, 1, 1, 1, -1]]));
  const result = await report({
    symbol,
    exchanges: ["binance", "bybit"],
    now: time,
  });
  assert.deepEqual(result.failed, ["bybit"]);
  assert.equal(result.venues.length, 1);
});
const alternate = {
  binance: fixtures.binance,
  bybit: fixtures.bybit,
  gateio: [
    [{ t: seconds, o: 98, h: 110, l: 90, c: 100, v: 4000 }],
    [{ create_time_ms: time, price: 100, size: -4000 }],
  ],
  kucoin: [
    kucoin([[...row.slice(0, 5), 4000, 400]]),
    kucoin([{ ts: time * 1e6, size: 4000, price: 100 }]),
  ],
  kraken: [
    { candles: [{ ...bar, time, volume: 4 }] },
    {
      result: "success",
      history: [{ ...trade, time: new Date(time).toISOString() }],
    },
  ],
  htx: [
    fixtures.htx[0],
    htx([{ data: [{ ts: time, price: 100, amount: 4000, quantity: 4 }] }]),
  ],
  okx: [
    okx([[...row.slice(0, 5), 4000, 4, 400]]),
    okx([{ ts: time, sz: 4000, px: 100 }]),
  ],
  bitget: fixtures.bitget,
};
for (const [exchange, responses] of Object.entries(alternate)) {
  test(exchange + " perpetual candles and trades use base volume", async () => {
    for (const [i, source] of ["candles", "trades"].entries()) {
      if (exchange === "gateio") mock(exchange, { quanto_multiplier: "0.001" });
      if (exchange === "kucoin") mock(exchange, kucoin({ multiplier: 0.001 }));
      if (exchange === "okx" && i) mock(exchange, okx([{ ctVal: "0.001" }]));
      mock(exchange, responses[i]);
      const r = await fetchMarket(exchange, { symbol, market: "perp", source });
      assert.deepEqual(r.samples, [
        { time, volume: 4, ...(i ? { price: 100 } : bar) },
      ]);
    }
  });
}
test("Hyperliquid spot resolves BTC to a listed UBTC/USDC pair", async () => {
  mock("hyperliquid", {
    tokens: [
      { name: "UBTC", index: 9 },
      { name: "USDC", index: 0 },
    ],
    universe: [{ name: "@42", tokens: [9, 0] }],
  });
  mock("hyperliquid", fixtures.hyperliquid[1]);
  const r = await fetchMarket("hyperliquid", {
    symbol,
    market: "spot",
    source: "trades",
  });
  assert.equal(r.symbol, "@42");
});
