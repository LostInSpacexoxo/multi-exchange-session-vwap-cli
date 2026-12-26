import { parseArgs } from "node:util";
import { formatPlan, formatReport, rowsText, type Format } from "./format.js";
import { exchanges, report, type Query, type Exchange } from "./markets.js";
import { InputError } from "./math.js";
import { plan, liveNotice, type Side } from "./planner.js";
const help = `multi-exchange-session-vwap-cli 0.1.0

Usage
  multi-exchange-session-vwap-cli vwap --symbol BTC/USDT [options]
  multi-exchange-session-vwap-cli compare --symbol BTC/USDT [options]
  multi-exchange-session-vwap-cli plan --symbol BTC/USDT --exchange NAME --notional-usd N [--orders 1..3] [--side buy|sell] [--live]
  multi-exchange-session-vwap-cli exchanges [--format table|json|csv]

Analytics
  --exchanges all|binance,bybit,...    default all
  --market spot|perp                  default spot except Hyperliquid perp
  --source candles|trades             default candles
  --session utc-day|asia|london|ny|HH:MM-HH:MM  UTC, default utc-day
  --anchor ISO|high|low               explicit timestamp overrides session
  --interval 1m|5m|15m|30m|1h|4h      default 15m
  --limit 1..300                      latest samples per venue, default 100
  --bands 1,2,3                       select standard deviation bands
  --format table|json|csv             default table
  --help, -h                          offline help

Read-only by default. Plan uses the default market, is dry-run unless --live
and requires environment credentials for live orders. Max USD 100 total,
3 limit orders. Hyperliquid uses referral SIEBLY and 0.1% builder-fee approval.`;
const string = { type: "string" } as const;
function parse(args: string[]) {
  try {
    const parsed = parseArgs({
      args,
      tokens: true,
      options: {
        symbol: string,
        session: string,
        anchor: string,
        interval: string,
        source: string,
        market: string,
        limit: string,
        bands: string,
        exchanges: string,
        exchange: string,
        format: string,
        "notional-usd": string,
        side: string,
        orders: string,
        live: { type: "boolean" },
      },
    });
    const tokens = parsed.tokens.filter((t) => t.kind === "option");
    if (tokens.length !== Object.keys(parsed.values).length) throw new Error();
    return parsed.values;
  } catch {
    throw new InputError("Invalid or repeated option. See --help.");
  }
}
function number(value: string | undefined) {
  if (value === undefined || !/^\d+(?:\.\d+)?$/.test(value))
    throw new InputError("Expected a decimal number");
  return Number(value);
}
export async function command(
  args: string[],
  warn: (text: string) => void = console.error,
) {
  if (args.includes("--live")) warn(liveNotice);
  if (!args.length || args.includes("--help") || args.includes("-h"))
    return help;
  if (args.length === 1 && args[0] === "--version") return "0.1.0";
  const [action, ...rest] = args;
  const flags = parse(rest);
  const format = (flags.format ?? "table") as Format;
  if (!["table", "json", "csv"].includes(format))
    throw new InputError("Expected table, json or csv");
  if (action === "exchanges") {
    if (Object.keys(flags).some((k) => k !== "format"))
      throw new InputError("exchanges accepts only --format");
    return rowsText(
      exchanges.map((exchange) => ({
        exchange,
        markets: exchange === "coinbase" ? "spot" : "spot,perp",
        default: exchange === "hyperliquid" ? "perp" : "spot",
      })),
      format,
    );
  }
  if (!["vwap", "compare", "plan"].includes(action))
    throw new InputError("Unknown command. See --help.");
  if (!flags.symbol) throw new InputError("Missing --symbol");
  const query = {
    symbol: flags.symbol,
    market: flags.market as Query["market"],
    source: flags.source as Query["source"],
    interval: flags.interval as Query["interval"],
    limit: flags.limit === undefined ? undefined : number(flags.limit),
    session: flags.session,
    anchor: flags.anchor,
  };
  if (action === "plan") {
    if (
      flags.exchanges !== undefined ||
      flags.market !== undefined ||
      flags.bands !== undefined
    )
      throw new InputError(
        "plan uses a single --exchange, its default market and fixed levels",
      );
    if (!flags.exchange || !flags["notional-usd"])
      throw new InputError("plan requires --exchange and --notional-usd");
    return formatPlan(
      await plan({
        ...query,
        exchange: flags.exchange as Exchange,
        notionalUsd: number(flags["notional-usd"]),
        orders: flags.orders === undefined ? 3 : number(flags.orders),
        live: flags.live,
        side: flags.side as Side | undefined,
      }),
      format,
    );
  }
  if (
    ["exchange", "notional-usd", "orders", "side", "live"].some((k) =>
      Object.hasOwn(flags, k),
    )
  )
    throw new InputError("Order options are only available for plan");
  const list =
    flags.exchanges === undefined || flags.exchanges === "all"
      ? exchanges
      : (flags.exchanges.split(",") as Exchange[]);
  const result = await report({
    ...query,
    exchanges: list,
    bands: flags.bands?.split(",").map(number),
  });
  if (result.partial.length)
    warn(
      "History starts after the requested window begins: " +
        result.partial.join(", "),
    );
  if (result.failed.length) warn("Unavailable: " + result.failed.join(", "));
  if (result.excluded.length)
    warn("No in-window volume: " + result.excluded.join(", "));
  return formatReport(result, format, action === "compare");
}
