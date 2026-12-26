import { MainClient, USDMClient } from "binance";
import { RestClientV5 } from "bybit-api";
import { RestClient as Gate } from "gateio-api";
import {
  SpotClient as Kucoin,
  FuturesClient as KucoinFutures,
} from "kucoin-api";
import { CBAdvancedTradeClient } from "coinbase-api";
import { RestClient as Hyperliquid } from "@siebly/hyperliquid-api";
import { SpotClient as Kraken, DerivativesClient } from "@siebly/kraken-api";
import {
  SpotClient as Htx,
  FuturesClient as HtxFutures,
} from "@siebly/htx-api";
import { RestClient as Okx } from "okx-api";
import { RestClientV2 } from "bitget-api";
import {
  InputError,
  validateSample,
  analyze,
  period,
  type AnalysisOptions,
  type Sample,
  type Candle,
  type Trade,
} from "./math.js";

export const exchanges = [
  "gateio",
  "kucoin",
  "coinbase",
  "hyperliquid",
  "kraken",
  "htx",
  "binance",
  "bybit",
  "okx",
  "bitget",
] as const;
export type Exchange = (typeof exchanges)[number];
export const intervals = {
  "1m": 1,
  "5m": 5,
  "15m": 15,
  "30m": 30,
  "1h": 60,
  "4h": 240,
} as const;
export type Market = "spot" | "perp";
export type Query = {
  symbol: string;
  market?: Market;
  source?: "candles" | "trades";
  limit?: number;
  interval?: keyof typeof intervals;
};
export const httpOptions = Object.freeze({ timeout: 15000, maxRedirects: 0 });
export function instrument(
  exchange: Exchange,
  input: string,
  market: Market = exchange === "hyperliquid" ? "perp" : "spot",
) {
  if (!exchanges.includes(exchange) || !["spot", "perp"].includes(market))
    throw new InputError("Unsupported exchange or market");
  const pair = /^([A-Z0-9]{1,20})\/(USD|USDC|USDT)$/.exec(input.toUpperCase());
  if (!pair || pair[1] === pair[2])
    throw new InputError("Expected BASE/USDT, BASE/USDC or BASE/USD");
  const [, base, quote] = pair;
  const perp = market === "perp";
  const xbt = base === "BTC" ? "XBT" : base;
  const usd = ["kraken", "coinbase"].includes(exchange);
  if (perp && exchange === "coinbase")
    throw new InputError("Coinbase supports spot only");
  if (perp && !usd && exchange !== "hyperliquid" && quote !== "USDT")
    throw new InputError("Expected USDT linear contract");
  const names = {
    gateio: base + "_" + quote,
    kucoin: perp ? xbt + "USDTM" : base + "-" + quote,
    coinbase: base + "-USD",
    hyperliquid: base,
    kraken: perp ? "PF_" + xbt + "USD" : xbt + "USD",
    htx: perp ? base + "-USDT" : (base + quote).toLowerCase(),
    binance: base + quote,
    bybit: base + quote,
    okx: base + "-" + quote + (perp ? "-SWAP" : ""),
    bitget: base + quote,
  };
  return { exchange, market, symbol: names[exchange] };
}
export function checkQuery({
  symbol,
  limit = 100,
  interval = "15m",
  source = "candles",
  market,
}: Query) {
  instrument("binance", symbol);
  if (market !== undefined && !["spot", "perp"].includes(market))
    throw new InputError("Unsupported market");
  if (!Number.isInteger(limit) || limit < 1 || limit > 300)
    throw new InputError("Limit must be 1 to 300");
  if (
    !Object.hasOwn(intervals, interval) ||
    !["trades", "candles"].includes(source)
  )
    throw new InputError("Invalid interval or source");
}
function trade(time: unknown, price: unknown, volume: unknown): Trade {
  return {
    time: Math.trunc(Number(time)),
    price: Number(price),
    volume: Number(volume),
  };
}
function candle([
  time,
  open,
  high,
  low,
  close,
  volume,
]: readonly unknown[]): Candle {
  return {
    time: Number(time),
    open: Number(open),
    high: Number(high),
    low: Number(low),
    close: Number(close),
    volume: Number(volume),
  };
}
const minutes = {
  "1m": "1min",
  "5m": "5min",
  "15m": "15min",
  "30m": "30min",
  "1h": "1hour",
  "4h": "4hour",
} as const;
const bars = {
  "1m": "1m",
  "5m": "5m",
  "15m": "15m",
  "30m": "30m",
  "1h": "1H",
  "4h": "4H",
} as const;
const granularities = {
  "1m": "ONE_MINUTE",
  "5m": "FIVE_MINUTE",
  "15m": "FIFTEEN_MINUTE",
  "30m": "THIRTY_MINUTE",
  "1h": "ONE_HOUR",
  "4h": "FOUR_HOUR",
} as const;
type Instrument = ReturnType<typeof instrument>;
async function read(
  info: Instrument,
  { limit = 100, interval = "15m", source }: Query,
): Promise<Sample[]> {
  const { exchange, symbol, market } = info;
  const perp = market === "perp",
    trades = source === "trades";
  const now = Date.now(),
    duration = intervals[interval] * 60000,
    start = now - limit * duration;
  const opts = httpOptions;
  switch (exchange) {
    case "binance": {
      const api = perp ? new USDMClient({}, opts) : new MainClient({}, opts);
      if (trades)
        return (await api.getRecentTrades({ symbol, limit })).map((t) =>
          trade(t.time, t.price, t.qty),
        );
      return (await api.getKlines({ symbol, interval, limit })).map(candle);
    }
    case "bybit": {
      const api = new RestClientV5({}, opts);
      const category = perp ? "linear" : "spot";
      if (trades)
        return (
          await api.getPublicTradingHistory({
            symbol,
            category,
            limit: Math.min(limit, 60),
          })
        ).result.list.map((t) => trade(t.time, t.price, t.size));
      const size = {
        "1m": "1",
        "5m": "5",
        "15m": "15",
        "30m": "30",
        "1h": "60",
        "4h": "240",
      } as const;
      return (
        await api.getKline({
          symbol,
          category,
          interval: size[interval],
          limit,
        })
      ).result.list.map(candle);
    }
    case "gateio": {
      const api = new Gate({}, opts);
      if (perp) {
        const params = { settle: "usdt", contract: symbol } as const;
        const size = Number(
          (await api.getFuturesContract(params)).quanto_multiplier,
        );
        if (trades)
          return (await api.getFuturesTrades({ ...params, limit })).map((t) =>
            trade(t.create_time_ms, t.price, Math.abs(t.size) * size),
          );
        return (
          await api.getFuturesCandles({ ...params, interval, limit })
        ).map((t) =>
          candle([t.t * 1000, t.o, t.h, t.l, t.c, Number(t.v) * size]),
        );
      }
      const params = { currency_pair: symbol, limit };
      if (trades)
        return (await api.getSpotTrades(params)).map((t) =>
          trade(t.create_time_ms, t.price, t.amount),
        );
      return (await api.getSpotCandles({ ...params, interval })).map((t) =>
        candle([+t[0] * 1000, t[5], t[3], t[4], t[2], t[6]]),
      );
    }
    case "kucoin": {
      if (perp) {
        const api = new KucoinFutures({}, opts);
        const mult = (await api.getSymbol({ symbol })).data.multiplier;
        if (trades) {
          const data = (await api.getMarketTrades({ symbol })).data;
          return [data]
            .flat()
            .map((t) => trade(t.ts / 1e6, t.price, t.size * mult));
        }
        return (
          await api.getKlines({
            symbol,
            granularity: intervals[interval],
            from: start,
            to: now,
          })
        ).data.map((t) => candle([...t.slice(0, 5), t[5] * mult]));
      }
      const api = new Kucoin({}, opts);
      if (trades)
        return (await api.getTradeHistories({ symbol })).data.map((t) =>
          trade(t.time / 1e6, t.price, t.size),
        );
      return (
        await api.getKlines({
          symbol,
          type: minutes[interval],
          startAt: Math.floor(start / 1000),
        })
      ).data.map((t) => candle([+t[0] * 1000, t[1], t[3], t[4], t[2], t[5]]));
    }
    case "coinbase": {
      const api = new CBAdvancedTradeClient({}, opts);
      const params = { product_id: symbol, limit };
      if (trades)
        return (await api.getPublicMarketTrades(params)).trades.map((t) =>
          trade(Date.parse(t.time), t.price, t.size),
        );
      return (
        await api.getPublicProductCandles({
          ...params,
          start: String(Math.floor(start / 1000)),
          end: String(Math.floor(now / 1000)),
          granularity: granularities[interval],
        })
      ).candles.map((t) =>
        candle([+t.start * 1000, t.open, t.high, t.low, t.close, t.volume]),
      );
    }
    case "hyperliquid": {
      const api = new Hyperliquid({}, opts);
      if (!perp) {
        const { tokens, universe } = await api.getSpotMetadata();
        const base = tokens.find(
          (t) => t.name === (symbol === "BTC" ? "UBTC" : symbol),
        );
        const quote = tokens.find((t) => t.name === "USDC");
        const pair = universe.find(
          (p) => p.tokens[0] === base?.index && p.tokens[1] === quote?.index,
        );
        if (!pair) throw new InputError("Unknown Hyperliquid spot pair");
        info.symbol = pair.name;
      }
      const coin = info.symbol;
      if (trades)
        return (await api.getRecentTrades({ coin })).map((t) =>
          trade(t.time, t.px, t.sz),
        );
      return (
        await api.getCandles({ coin, interval, startTime: start, endTime: now })
      ).map((t) => candle([t.t, t.o, t.h, t.l, t.c, t.v]));
    }
    case "kraken": {
      if (perp) {
        const api = new DerivativesClient({}, opts);
        if (trades)
          return (await api.getTradeHistory({ symbol })).history.map((t) =>
            trade(Date.parse(t.time), t.price, t.size),
          );
        return (
          await api.getCandles({
            symbol,
            tickType: "trade",
            resolution: interval,
            count: limit,
          })
        ).candles.map((t) =>
          candle([t.time, t.open, t.high, t.low, t.close, t.volume]),
        );
      }
      const api = new Kraken({}, opts);
      if (trades) {
        const { result } = await api.getRecentTrades({
          pair: symbol,
          count: limit,
        });
        return (Object.values(result).find((v) => Array.isArray(v)) ?? []).map(
          (t) => trade(t[2] * 1000, t[0], t[1]),
        );
      }
      const { result } = await api.getCandles({
        pair: symbol,
        interval: intervals[interval],
      });
      return (Object.values(result).find((v) => Array.isArray(v)) ?? []).map(
        (t) => candle([t[0] * 1000, ...t.slice(1, 5), t[6]]),
      );
    }
    case "htx": {
      const period = interval === "1h" ? "60min" : minutes[interval];
      if (perp) {
        const api = new HtxFutures({}, opts);
        const params = { contract_code: symbol, size: limit };
        if (trades)
          return (await api.getLinearSwapTradeHistory(params)).data.flatMap(
            (g) => g.data.map((t) => trade(t.ts, t.price, t.quantity)),
          );
        return (await api.getLinearSwapKlines({ ...params, period })).data.map(
          (t) =>
            candle([t.id * 1000, t.open, t.high, t.low, t.close, t.amount]),
        );
      }
      const api = new Htx({}, opts);
      if (trades)
        return (
          await api.getHistoryTrades({ symbol, size: limit })
        ).data.flatMap((g) =>
          g.data.map((t) => trade(t.ts, t.price, t.amount)),
        );
      return (await api.getKlines({ symbol, size: limit, period })).data.map(
        (t) => candle([t.id * 1000, t.open, t.high, t.low, t.close, t.amount]),
      );
    }
    case "okx": {
      const api = new Okx({}, opts);
      const instId = symbol;
      if (trades) {
        const mult = perp
          ? Number(
              (await api.getInstruments({ instId, instType: "SWAP" }))[0].ctVal,
            )
          : 1;
        return (await api.getTrades({ instId, limit })).map((t) =>
          trade(t.ts, t.px, +t.sz * mult),
        );
      }
      return (
        await api.getCandles({
          instId,
          limit: String(limit),
          bar: bars[interval],
        })
      ).map((t) => candle([...t.slice(0, 5), t[perp ? 6 : 5]]));
    }
    case "bitget": {
      const api = new RestClientV2({}, opts);
      const params = { symbol, limit: String(limit) };
      const futures = { ...params, productType: "USDT-FUTURES" } as const;
      if (trades) {
        const res = perp
          ? await api.getFuturesRecentTrades(futures)
          : await api.getSpotRecentTrades(params);
        return res.data.map((t) => trade(t.ts, t.price, t.size));
      }
      const granularity =
        interval === "1h" || interval === "4h" ? interval : minutes[interval];
      const res = perp
        ? await api.getFuturesCandles({
            ...futures,
            granularity: bars[interval],
          })
        : await api.getSpotCandles({ ...params, granularity });
      return res.data.map(candle);
    }
  }
}
export async function fetchMarket(exchange: Exchange, query: Query) {
  checkQuery(query);
  const info = instrument(exchange, query.symbol, query.market);
  try {
    const rows = await read(info, query);
    const samples = rows
      .sort((a, b) => a.time - b.time)
      .slice(-(query.limit ?? 100));
    if (!samples.length) throw new Error();
    samples.forEach(validateSample);
    return { ...info, samples };
  } catch {
    throw new InputError(`Public market data unavailable for ${exchange}`);
  }
}
export async function report(
  query: Query & AnalysisOptions & { exchanges?: readonly Exchange[] },
) {
  checkQuery(query);
  period(query);
  const list = query.exchanges ?? exchanges;
  if (
    !list.length ||
    new Set(list).size !== list.length ||
    list.some((e) => !exchanges.includes(e))
  )
    throw new InputError("Expected distinct supported exchanges");
  const results = await Promise.allSettled(
    list.map((e) => fetchMarket(e, query)),
  );
  const failed = list.filter((_, i) => results[i].status === "rejected");
  const series = results.flatMap((r) =>
    r.status === "fulfilled" ? [r.value] : [],
  );
  if (!series.length)
    throw new InputError("No market data from " + failed.join(", "));
  const result = analyze(series, query);
  const width =
    query.source === "trades" ? 1 : intervals[query.interval ?? "15m"] * 60000;
  const partial = series
    .filter(
      (s) =>
        s.samples[0].time >= result.window.start + width &&
        !result.excluded.includes(s.exchange),
    )
    .map((s) => s.exchange);
  return { ...result, failed, partial };
}
