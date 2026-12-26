import { test, after } from "node:test";
import { randomBytes, generateKeyPairSync } from "node:crypto";
import assert from "node:assert/strict";
import nock from "nock";
import { plan, buildOrders, exchanges } from "../dist/index.js";
nock.disableNetConnect();
after(() => nock.cleanAll());
const metrics = { vwap: 100.017, sigma: 2.023, current: 99 };
const rules = { tick: "0.05", step: "0.001" };
test("directional tick and lot rounding within the aggregate budget", () => {
  const orders = buildOrders(metrics, rules, { notionalUsd: 100 });
  assert.deepEqual(
    orders.map((o) => o.price),
    ["100", "97.95", "95.95"],
  );
  assert.ok(orders.reduce((sum, o) => sum + +o.notional, 0) <= 100);
  assert.equal(orders[0].size, "0.333");
  const sell = buildOrders({ ...metrics, current: 110 }, rules, {
    notionalUsd: 60,
    orders: 2,
  });
  assert.deepEqual(
    sell.map((o) => o.price),
    ["100.05", "102.05"],
  );
  assert.equal(sell[0].side, "sell");
  assert.equal(
    buildOrders({ ...metrics, sigma: 0 }, rules, { notionalUsd: 60 }).length,
    1,
  );
  assert.throws(() =>
    buildOrders(metrics, { ...rules, minCost: 10 }, { notionalUsd: 28 }),
  );
});
const defaults = {
  exchange: "binance",
  symbol: "BTC/USDT",
  notionalUsd: 60,
  orders: 1,
};
test("reject invalid live requests before IO", async () => {
  for (const notionalUsd of [0, -1, 100.001, Infinity, NaN, "20"])
    await assert.rejects(
      plan({ ...defaults, notionalUsd, live: true }),
      /Notional/,
    );
  for (const orders of [-1, 0, 1.5, 4])
    await assert.rejects(plan({ ...defaults, orders }), /orders/);
  await assert.rejects(plan({ ...defaults, live: "false" }), /boolean/);
  delete process.env.BINANCE_API_KEY;
  await assert.rejects(plan({ ...defaults, live: true }), /BINANCE_API_KEY/);
});
const time = Math.floor(Date.now() / 900000) * 900000;
const sec = time / 1000;
const row = [time, 100, 100, 100, 100, 1];
const kraken = (result) => ({ error: [], result });
const bybit = (list) => ({ retCode: 0, result: { list } });
const kucoin = (data) => ({ code: "200000", data });
const htx = (data) => ({ status: "ok", data });
const okx = (data) => ({ code: "0", msg: "", data });
const bitget = (data) => ({ code: "00000", data });
const price = "0.01",
  step = "0.001";
const responses = {
  binance: [
    [row],
    {
      symbols: [
        {
          filters: [
            { filterType: "PRICE_FILTER", tickSize: price },
            { filterType: "LOT_SIZE", stepSize: step },
          ],
        },
      ],
    },
    { orderId: 1 },
  ],
  kucoin: [
    kucoin([[sec, 100, 100, 100, 100, 1]]),
    kucoin({ priceIncrement: price, baseIncrement: step }),
    kucoin({ orderId: "1" }),
  ],
  gateio: [
    [[sec, 100, 100, 100, 100, 100, 1, true]],
    { precision: 2, amount_precision: 3 },
    { id: "1" },
  ],
  coinbase: [
    {
      candles: [
        { start: sec, open: 100, high: 100, low: 100, close: 100, volume: 1 },
      ],
    },
    { price_increment: price, base_increment: step },
    { success: true },
  ],
  bybit: [
    bybit([row]),
    bybit([
      {
        priceFilter: { tickSize: price },
        lotSizeFilter: { basePrecision: step },
      },
    ]),
    { retCode: 0, result: { orderId: "1" } },
  ],
  kraken: [
    kraken({ XXBTZUSD: [[sec, 100, 100, 100, 100, 100, 1]] }),
    kraken({ XXBTZUSD: { tick_size: price, lot_decimals: 3 } }),
    kraken({ txid: ["1"] }),
  ],
  htx: [
    htx([{ id: sec, open: 100, high: 100, low: 100, close: 100, amount: 1 }]),
    htx([{ symbol: "btcusdt", pp: 2, ap: 3 }]),
    htx("1"),
  ],
  okx: [
    okx([row]),
    okx([{ tickSz: price, lotSz: step }]),
    okx([{ sCode: "0" }]),
  ],
  bitget: [
    bitget([row]),
    bitget([{ pricePrecision: "2", quantityPrecision: "3" }]),
    bitget({ orderId: "1" }),
  ],
};
function mockReads(exchange) {
  const [bars, metadata] = responses[exchange];
  return nock(/https:\/\/.*/)
    .get(/.*/)
    .reply(200, bars)
    .get(/.*/)
    .reply(200, metadata);
}
test("dry run sends only keyless reads", async () => {
  const scope = mockReads("binance");
  const result = await plan(defaults);
  assert.equal(result.submitted, 0);
  assert.equal(result.orders[0].size, "0.6");
  scope.done();
});
function setup(exchange) {
  const prefix = exchange.toUpperCase();
  process.env[prefix + "_API_KEY"] = randomBytes(16).toString("hex");
  process.env[prefix + "_API_SECRET"] =
    exchange === "coinbase"
      ? generateKeyPairSync("ec", {
          namedCurve: "prime256v1",
        }).privateKey.export({ format: "pem", type: "sec1" })
      : randomBytes(32).toString("base64");
  process.env[prefix + "_API_PASSPHRASE"] = randomBytes(16).toString("hex");
  process.env.HTX_ACCOUNT_ID = "1";
}
for (const exchange of exchanges.filter((x) => x !== "hyperliquid")) {
  test(exchange + " SDK signs and retains attribution", async () => {
    setup(exchange);
    const reads = mockReads(exchange);
    let headers, body, params;
    const scope = nock(/https:\/\/.*/)
      .post(/.*/)
      .reply(function (path, data) {
        headers = this.req.headers;
        params = new URL(path, "https://test.invalid").searchParams;
        body =
          typeof data === "string"
            ? Object.fromEntries(new URLSearchParams(data))
            : data;
        return [200, responses[exchange][2]];
      });
    const result = await plan({ ...defaults, exchange, live: true });
    assert.equal(result.submitted, 1);
    reads.done();
    scope.done();
    const signed = (key) => assert.ok(headers[key]?.length > 0);
    switch (exchange) {
      case "binance":
        assert.ok(params.has("signature"));
        assert.match(params.get("newClientOrderId"), /^x-C5MUFJUJ/);
        break;
      case "gateio":
        signed("sign");
        assert.equal(headers["x-gate-channel-id"], "gateapinode");
        break;
      case "kucoin":
        signed("kc-api-sign");
        signed("kc-api-partner-sign");
        assert.equal(headers["kc-api-partner"], "NODESDK");
        break;
      case "coinbase":
        signed("authorization");
        assert.match(body.client_order_id, /^cbnode/);
        break;
      case "bybit":
        signed("x-bapi-sign");
        assert.equal(headers["x-referer"], "bybitapinode");
        break;
      case "kraken":
        signed("api-sign");
        assert.equal(body.broker, "AA56 N84G TOOP ELJQ");
        break;
      case "htx":
        assert.ok(params.has("Signature"));
        assert.equal(body.channel_code, "AA8568bd0c");
        break;
      case "okx":
        signed("ok-access-sign");
        assert.equal(body.tag, "159881cb7207BCDE");
        break;
      case "bitget":
        signed("access-sign");
        assert.equal(headers["x-channel-api-code"], "hbnni");
        break;
    }
  });
}
test("Hyperliquid signs the referral and uses approved SDK builder", async () => {
  process.env.HYPERLIQUID_PRIVATE_KEY = "0x" + randomBytes(32).toString("hex");
  const meta = { universe: [{ name: "BTC", szDecimals: 5 }] };
  const info = {
    meta,
    allPerpMetas: [meta],
    perpDexs: [null],
    spotMeta: { tokens: [], universe: [] },
    userRole: { role: "user" },
    maxBuilderFee: 100,
    candleSnapshot: [{ t: time, o: 100, h: 100, l: 100, c: 100, v: 1 }],
  };
  const actions = [];
  const scope = nock(/https:\/\/.*/)
    .persist()
    .post("/info")
    .reply((_, body) => [200, info[body.type]])
    .post("/exchange")
    .reply((_, body) => {
      actions.push(body);
      return [
        200,
        {
          status: "ok",
          response: {
            type: "order",
            data: { statuses: [{ resting: { oid: 1 } }] },
          },
        },
      ];
    });
  const result = await plan({
    ...defaults,
    exchange: "hyperliquid",
    live: true,
  });
  assert.equal(result.submitted, 1);
  scope.persist(false);
  for (const { signature } of actions) assert.ok(signature.r && signature.s);
  assert.equal(
    actions.find((b) => b.action.type === "setReferrer").action.code,
    "SIEBLY",
  );
  assert.deepEqual(
    actions.find((b) => b.action.type === "order").action.builder,
    { b: "0x72f1ad41b790228c4bc4c08eb1e007bf6e4448c2", f: 100 },
  );
});
test("a rejected order stops the sequence and redacts the SDK error", async () => {
  setup("binance");
  const previous = [time - 900000, 95, 95, 95, 95, 1];
  const [, metadata] = responses.binance;
  const scope = nock(/https:\/\/.*/)
    .get(/.*/)
    .reply(200, [previous, row])
    .get(/.*/)
    .reply(200, metadata)
    .post(/.*/)
    .reply(200, { orderId: 1 })
    .post(/.*/)
    .reply(400, { msg: process.env.BINANCE_API_KEY });
  await assert.rejects(
    plan({
      ...defaults,
      orders: 3,
      anchor: new Date(time - 900000).toISOString(),
      live: true,
    }),
    {
      message:
        "Order not confirmed after 1 acknowledged. Check venue before retrying.",
    },
  );
  scope.done();
});
