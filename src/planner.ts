import { Decimal } from "decimal.js";
import { InputError, type AnalysisOptions } from "./math.js";
import { report, instrument, type Query, type Exchange } from "./markets.js";
import { getRules, sender } from "./orders.js";

const Money = Decimal.clone({ precision: 60, rounding: Decimal.ROUND_DOWN });
export type Side = "buy" | "sell";
export type Rules = {
  tick: string;
  step: string;
  minSize?: string | number;
  minCost?: string | number;
  significantDigits?: number;
};
type OrderOptions = { notionalUsd: number; side?: Side; orders?: number };
export type Order = {
  level: number;
  side: Side;
  price: string;
  size: string;
  notional: string;
};
function validate({ notionalUsd, orders = 3, side }: OrderOptions) {
  if (!Number.isFinite(notionalUsd) || notionalUsd <= 0 || notionalUsd > 100)
    throw new InputError("Notional must be positive and at most USD 100");
  if (!Number.isInteger(orders) || orders < 1 || orders > 3)
    throw new InputError("Expected 1 to 3 orders");
  if (side !== undefined && side !== "buy" && side !== "sell")
    throw new InputError("Expected buy or sell");
}
export function buildOrders(
  { vwap, sigma, current }: { vwap: number; sigma: number; current: number },
  rules: Rules,
  options: OrderOptions,
): Order[] {
  validate(options);
  const {
    notionalUsd,
    orders = 3,
    side = current > vwap ? "sell" : "buy",
  } = options;
  if (
    ![vwap, current, sigma].every(Number.isFinite) ||
    vwap <= 0 ||
    current <= 0 ||
    sigma < 0
  )
    throw new InputError("Invalid VWAP levels");
  const tick = new Money(rules.tick),
    step = new Money(rules.step);
  const minSize = new Money(rules.minSize ?? 0),
    minCost = new Money(rules.minCost ?? 0);
  if (
    ![step, tick, minCost, minSize].every(
      (n) => n.isFinite() && n.gte(0) && n.lte("1e20") && n.dp() <= 18,
    ) ||
    tick.isZero() ||
    step.isZero()
  )
    throw new InputError("Invalid market increments");
  const levels = new Map<string, number>();
  for (let i = 0; i < orders; i++) {
    const level = i === 0 ? 0 : side === "buy" ? -i : i;
    const raw = new Money(vwap).plus(new Money(sigma).times(level));
    if (raw.lte(0)) continue;
    // Hyperliquid accepts integer prices regardless of significant digits.
    const unit = rules.significantDigits
      ? Money.max(
          tick,
          Money.min(1, new Money(10).pow(raw.e + 1 - rules.significantDigits)),
        )
      : tick;
    const price = raw.toNearest(
      unit,
      side === "buy" ? Decimal.ROUND_FLOOR : Decimal.ROUND_CEIL,
    );
    if (price.gt(0) && !levels.has(price.toFixed()))
      levels.set(price.toFixed(), level);
  }
  if (!levels.size) throw new InputError("No valid limit prices");
  const budget = new Money(notionalUsd).div(levels.size);
  let total = new Money(0);
  return Array.from(levels, ([price, level]) => {
    const size = budget.div(price).div(step).floor().times(step);
    const cost = size.times(price);
    total = total.plus(cost);
    if (size.lte(0) || size.lt(minSize) || cost.lt(minCost))
      throw new InputError("Below venue minimum. Use fewer orders.");
    if (total.gt(notionalUsd) || total.gt(100))
      throw new InputError("Notional cap exceeded");
    return {
      side,
      level,
      price,
      size: size.toFixed(),
      notional: cost.toFixed(),
    };
  });
}
export const liveNotice =
  "LIVE orders enabled. @siebly/hyperliquid-api uses referral SIEBLY and a 0.1% builder-fee approval.";
export type PlanOptions = Omit<Query, "market"> &
  AnalysisOptions &
  OrderOptions & { exchange: Exchange; live?: boolean };
export async function plan(options: PlanOptions) {
  const opts = { ...options };
  validate(opts);
  const { exchange, symbol, live = false } = opts;
  if (typeof live !== "boolean")
    throw new InputError("Expected explicit live boolean");
  const info = instrument(exchange, symbol);
  const send = live ? sender(exchange, info.symbol) : undefined;
  const { composite } = await report({
    ...opts,
    market: info.market,
    exchanges: [exchange],
  });
  let rules: Rules;
  try {
    rules = await getRules(exchange, info.symbol);
  } catch {
    throw new InputError("Cannot resolve venue increments");
  }
  const orders = buildOrders(composite, rules, opts);
  let submitted = 0;
  if (send) {
    for (const order of orders) {
      try {
        if (!(await send(order))) throw new Error();
        submitted++;
      } catch {
        throw new InputError(
          `Order not confirmed after ${submitted} acknowledged. Check venue before retrying.`,
        );
      }
    }
  }
  return { ...info, live, submitted, orders };
}
