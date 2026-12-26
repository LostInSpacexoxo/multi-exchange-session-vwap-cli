import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import nock from "nock";
import { command } from "../dist/command.js";
import { analyze, formatReport } from "../dist/index.js";
nock.disableNetConnect();
after(() => nock.cleanAll());
const base = ["--symbol", "BTC/USDT"];
test("offline help, exchange matrix and CSV escaping", async () => {
  assert.match(await command(["--help"]), /vwap --symbol/);
  const rows = JSON.parse(await command(["exchanges", "--format", "json"]));
  assert.equal(rows.length, 10);
  assert.equal(rows.find((r) => r.exchange === "coinbase").markets, "spot");
  assert.match(
    await command(["exchanges", "--format", "csv"]),
    /bybit,"spot,perp",spot/,
  );
});
test("invalid inputs terminate before SDK calls", async () => {
  for (const args of [
    ["--limit", "0"],
    ["--limit", "301"],
    ["--bands", "4"],
    ["--interval", "3d"],
    ["--exchanges", "unknown"],
    ["--exchanges", "binance,binance"],
    ["--format", "pdf"],
    ["--source", "both"],
    ["--market", "futures"],
    ["--session", "bad"],
    ["--anchor", "yesterday"],
    ["--symbol", "ETH/USDT"],
    ["--unknown"],
  ])
    await assert.rejects(
      command(["vwap", ...base, ...args]),
      (e) => !e.message.includes("market data"),
    );
  await assert.rejects(command(["vwap"]), /symbol/);
  await assert.rejects(command(["plan", ...base]), /notional/);
  const run = spawnSync(
    process.execPath,
    [
      "dist/cli.js",
      "plan",
      ...base,
      "--exchange",
      "bybit",
      "--notional-usd",
      "150",
      "--live",
    ],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 1);
  assert.match(run.stderr, /SIEBLY.*0.1%/);
  assert.match(run.stderr, /100/);
  assert.equal(run.stdout, "");
});
test("vwap JSON and compare table through real SDK against mocked candles", async () => {
  const time = Date.now() - 100;
  const scope = nock(/https:\/\/.*/)
    .get(/klines/)
    .twice()
    .reply(200, [[time, 100, 110, 90, 100, 2]]);
  const options = [
    ...base,
    "--exchanges",
    "binance",
    "--bands",
    "2",
    "--anchor",
    new Date(time).toISOString(),
  ];
  const result = JSON.parse(
    await command(["vwap", ...options, "--format", "json"]),
  );
  assert.equal(result.composite.vwap, 100);
  assert.deepEqual(result.composite.bands, [
    { level: 2, lower: 100, upper: 100 },
  ]);
  assert.match(
    await command(["compare", ...options]),
    /vsCompositeBps.*\nbinance/,
  );
  scope.done();
});
test("selected bands, comparison ranking, CSV and flat z-score", () => {
  const now = Date.now();
  const result = {
    ...analyze(
      [102, 100].map((price, i) => ({
        exchange: i ? "bybit" : "binance",
        market: "spot",
        symbol: "BTCUSDT",
        samples: [{ price, time: now, volume: 2 }],
      })),
      { now, bands: [1, 3] },
    ),
    failed: [],
  };
  const csv = formatReport(result, "csv");
  assert.match(csv, /lower1,upper1,lower3,upper3/);
  assert.equal(csv.split("\n").length, 4);
  const sorted = JSON.parse(formatReport(result, "json", true));
  assert.equal(sorted.venues[0].exchange, "bybit");
  assert.equal(sorted.venues[0].zScore, null);
  assert.match(formatReport(result), /VWAP dispersion: 1 /);
});
test("plan CLI is dry-run by default", async () => {
  nock(/https:\/\/.*/)
    .get(/klines/)
    .reply(200, [[Date.now(), 100, 100, 100, 100, 1]])
    .get(/exchangeInfo/)
    .reply(200, {
      symbols: [
        {
          filters: [
            { filterType: "PRICE_FILTER", tickSize: "0.01" },
            { filterType: "LOT_SIZE", stepSize: "0.001" },
          ],
        },
      ],
    });
  assert.match(
    await command([
      "plan",
      ...base,
      "--exchange",
      "binance",
      "--notional-usd",
      "60",
    ]),
    /DRY-RUN/,
  );
});
