import { test } from "node:test";
import assert from "node:assert/strict";
import {
  sessionWindow,
  calculateVwap,
  analyze,
  timestamp,
} from "../dist/index.js";
const day = Date.UTC(2026, 11, 26);
const h = 3600000;
const trade = (hour, price, volume = 1) => ({
  time: day + hour * h,
  price,
  volume,
});
const data = [trade(1, 100), trade(2, 104, 3)];
test("weighted population variance, distance and bands", () => {
  const r = calculateVwap(data);
  assert.equal(r.vwap, 103);
  assert.equal(r.variance, 3);
  assert.equal(r.zScore, 1 / Math.sqrt(3));
  assert.equal(r.distanceBps, 10000 / 103);
  assert.equal(r.bands[2].lower, 103 - 3 * Math.sqrt(3));
  assert.equal(r.bands[1].upper, 103 + 2 * Math.sqrt(3));
  assert.deepEqual(calculateVwap(data, [2]).bands, [r.bands[1]]);
});
test("HLC3, sort by time, zero volume and flat markets", () => {
  const r = calculateVwap([
    { time: day + 3 * h, open: 90, high: 120, low: 80, close: 100, volume: 2 },
    trade(2, 110, 0),
    trade(1, 100),
  ]);
  assert.equal(r.volume, 3);
  assert.equal(r.zScore, null);
  assert.equal(r.current, 100);
  assert.equal(r.vwap, 100);
  assert.equal(
    calculateVwap([
      { time: day, open: 90, high: 120, low: 90, close: 120, volume: 2 },
    ]).vwap,
    110,
  );
  for (const x of [
    [],
    [trade(1, 1, 0)],
    [trade(1, -1)],
    [trade(1, 1, -1)],
    [trade(NaN, 1)],
    [trade(1, Infinity)],
  ])
    assert.throws(() => calculateVwap(x));
  for (const b of [[], [1, 1], [0], [4]])
    assert.throws(() => calculateVwap(data, b));
});
test("UTC sessions, previous session and midnight wrap", () => {
  assert.deepEqual(sessionWindow("utc-day", day), {
    start: day,
    end: day + 24 * h,
  });
  assert.deepEqual(sessionWindow("asia", day + 12 * h), {
    start: day,
    end: day + 8 * h,
  });
  assert.deepEqual(sessionWindow("london", day + 6 * h), {
    start: day - 17 * h,
    end: day - 8 * h,
  });
  assert.deepEqual(sessionWindow("ny", day + 13 * h), {
    start: day + 13 * h,
    end: day + 22 * h,
  });
  assert.deepEqual(sessionWindow("22:15-03:00", day), {
    start: day - 1.75 * h,
    end: day + 3 * h,
  });
  for (const s of ["25:00-20:00", "00:00-00:00", "bogus"])
    assert.throws(() => sessionWindow(s, day));
  assert.equal(timestamp("2026-12-26T01:00:00+01:00"), day);
  for (const s of ["2026-02-29T00:00:00Z", "2026-12-26", "2026-12-26T00:00"])
    assert.throws(() => timestamp(s));
});
const venue = (samples, exchange = "binance") => ({
  exchange,
  market: "spot",
  symbol: "BTCUSDT",
  samples,
});
test("composite pools volume, latest prices, and dispersion is population sigma", () => {
  const report = analyze([venue(data), venue([trade(2, 107, 6)], "bybit")], {
    now: day + 3 * h,
  });
  assert.equal(report.composite.vwap, 105.4);
  assert.equal(report.composite.current, 105.8);
  assert.equal(report.dispersion, 2);
  assert.equal(report.composite.volume, 10);
});
test("half-open window, no future observations and ISO anchor supersedes session", () => {
  const input = [venue([...data, trade(8, 108), trade(10, 109)])];
  assert.equal(
    analyze(input, { now: day + 9 * h, session: "asia" }).composite.volume,
    4,
  );
  assert.equal(
    analyze(input, { now: day + 9 * h, anchor: "2026-12-26T02:00:00Z" })
      .composite.volume,
    4,
  );
  assert.throws(() => analyze(input, { now: day }));
});
test("swing uses intrabar extremes and includes anchor bar", () => {
  const samples = [
    ...data,
    { time: day + 3 * h, open: 90, high: 110, low: 85, close: 100, volume: 1 },
    trade(4, 99),
  ];
  for (const anchor of ["high", "low"])
    assert.equal(
      analyze([venue(samples)], { now: day + 6 * h, anchor }).composite.volume,
      2,
    );
});
test("after the close use the latest observed price with session-only volume", () => {
  const r = analyze([venue([...data, trade(8, 108, 5), trade(11, 110)])], {
    now: day + 9 * h,
    session: "asia",
  });
  assert.equal(r.composite.current, 108);
  assert.equal(r.composite.volume, 4);
  assert.equal(r.composite.vwap, 103);
  assert.equal(r.composite.last, day + 2 * h);
});
test("band calculations remain stable with large prices and small differences", () => {
  const r = calculateVwap([trade(1, 1e10), trade(2, 1e10 + 2)]);
  assert.equal(r.variance, 1);
  assert.equal(r.vwap, 1e10 + 1);
  assert.throws(() =>
    calculateVwap([
      { time: day, open: 90, high: 80, low: 70, close: 80, volume: 2 },
    ]),
  );
});
