import { MainClient } from "binance";
import { RestClientV5 } from "bybit-api";
import { RestClient as Gate } from "gateio-api";
import { SpotClient as Kucoin } from "kucoin-api";
import { CBAdvancedTradeClient } from "coinbase-api";
import { RestClient as Hyperliquid } from "@siebly/hyperliquid-api";
import { SpotClient as Kraken } from "@siebly/kraken-api";
import { SpotClient as Htx } from "@siebly/htx-api";
import { RestClient as Okx } from "okx-api";
import { RestClientV2 } from "bitget-api";
import { InputError } from "./math.js";
import { httpOptions as opts, type Exchange } from "./markets.js";
import type { Order, Rules } from "./planner.js";

function increment(value?: string | number) {
  if (
    value == null ||
    value === "" ||
    !Number.isInteger(+value) ||
    +value < 0 ||
    +value > 18
  )
    throw new Error();
  return "1e-" + value;
}
export async function getRules(
  exchange: Exchange,
  symbol: string,
): Promise<Rules> {
  switch (exchange) {
    case "binance": {
      const { symbols } = await new MainClient({}, opts).getExchangeInfo({
        symbol,
      });
      const filters = symbols[0].filters;
      const price = filters.find((f) => f.filterType === "PRICE_FILTER");
      const lot = filters.find((f) => f.filterType === "LOT_SIZE");
      const cost = filters.find(
        (f) => f.filterType === "NOTIONAL" || f.filterType === "MIN_NOTIONAL",
      );
      if (!price || !lot) throw new Error();
      return {
        tick: String(price.tickSize),
        step: String(lot.stepSize),
        minSize: lot.minQty,
        minCost: cost?.minNotional,
      };
    }
    case "bybit": {
      const r = (
        await new RestClientV5({}, opts).getInstrumentsInfo({
          symbol,
          category: "spot",
        })
      ).result.list[0];
      return {
        tick: r.priceFilter.tickSize,
        step: r.lotSizeFilter.basePrecision,
        minSize: r.lotSizeFilter.minOrderQty,
        minCost: r.lotSizeFilter.minOrderAmt,
      };
    }
    case "gateio": {
      const r = await new Gate({}, opts).getSpotCurrencyPair({
        currency_pair: symbol,
      });
      return {
        tick: increment(r.precision),
        step: increment(r.amount_precision),
        minSize: r.min_base_amount,
        minCost: r.min_quote_amount,
      };
    }
    case "kucoin": {
      const { data: r } = await new Kucoin({}, opts).getSymbol({ symbol });
      return {
        tick: r.priceIncrement,
        step: r.baseIncrement,
        minSize: r.baseMinSize,
        minCost: r.minFunds,
      };
    }
    case "coinbase": {
      const r = await new CBAdvancedTradeClient({}, opts).getPublicProduct({
        product_id: symbol,
      });
      return {
        tick: r.price_increment || r.quote_increment,
        step: r.base_increment,
        minSize: r.base_min_size,
        minCost: r.quote_min_size,
      };
    }
    case "kraken": {
      const { result } = await new Kraken({}, opts).getAssetPairs({
        pair: symbol,
      });
      const r = Object.values(result)[0];
      return {
        tick: r.tick_size ?? increment(r.pair_decimals),
        step: increment(r.lot_decimals),
        minSize: r.ordermin,
        minCost: r.costmin,
      };
    }
    case "htx": {
      const r = (
        await new Htx({}, opts).getMarketSymbolsSettings({ symbols: symbol })
      ).data.find((s) => s.symbol === symbol)!;
      return {
        tick: increment(r.pp),
        step: increment(r.ap),
        minSize: r.lominoa ?? r.minoa,
        minCost: r.minov,
      };
    }
    case "okx": {
      const [r] = await new Okx({}, opts).getInstruments({
        instId: symbol,
        instType: "SPOT",
      });
      return { tick: r.tickSz, step: r.lotSz, minSize: r.minSz };
    }
    case "bitget": {
      const [r] = (
        await new RestClientV2({}, opts).getSpotSymbolInfo({ symbol })
      ).data;
      return {
        tick: increment(r.pricePrecision),
        step: increment(r.quantityPrecision),
        minCost: r.minTradeUSDT,
        minSize: r.minTradeAmount,
      };
    }
    case "hyperliquid": {
      const meta = await new Hyperliquid({}, opts).getPerpMetadata();
      const r = meta.universe.find((a) => a.name === symbol)!;
      return {
        tick: increment(6 - r.szDecimals),
        step: increment(r.szDecimals),
        minCost: 10,
        significantDigits: 5,
      };
    }
  }
}

function required(exchange: Exchange, suffix: string) {
  const key = exchange.toUpperCase() + "_" + suffix;
  const value = process.env[key]?.trim();
  if (!value) throw new InputError("Live mode requires " + key);
  return value;
}
type Send = (order: Order) => Promise<boolean>;
export function sender(exchange: Exchange, symbol: string): Send {
  if (
    Object.keys(process.env).some(
      (k) =>
        /^(GATE|KUCOIN|CB|HTX|KRAKEN|BYBIT|BITGET|BINANCE|OKX|HYPERLIQUID)TRACE$|^NODE_DEBUG$/.test(
          k,
        ) && process.env[k],
    )
  )
    throw new InputError(
      "Disable SDK tracing and Node debug output before live mode",
    );
  if (exchange === "hyperliquid") {
    const privateKey = required(exchange, "PRIVATE_KEY");
    let api: Hyperliquid;
    return async ({ price, size, side }) => {
      api ??= new Hyperliquid({ privateKey }, opts);
      const res = await api.submitLimitOrder({
        symbol,
        price,
        size,
        side,
        timeInForce: "Gtc",
      });
      if (res.status !== "ok") return false;
      const status = res.response.data.statuses[0];
      return !!status && ("filled" in status || "resting" in status);
    };
  }
  const apiKey = required(exchange, "API_KEY"),
    apiSecret = required(exchange, "API_SECRET").replaceAll("\\n", "\n");
  const auth = { apiKey, apiSecret };
  const pass = ["kucoin", "okx", "bitget"].includes(exchange)
    ? required(exchange, "API_PASSPHRASE")
    : undefined;
  const account = exchange === "htx" ? required(exchange, "ACCOUNT_ID") : "";
  return async ({ price, size, side }) => {
    const upper = side === "buy" ? "BUY" : "SELL";
    switch (exchange) {
      case "binance":
        return !!(
          await new MainClient(
            { api_key: apiKey, api_secret: apiSecret },
            opts,
          ).submitNewOrder({
            symbol,
            side: upper,
            type: "LIMIT",
            timeInForce: "GTC",
            price,
            quantity: size,
          })
        ).orderId;
      case "bybit": {
        const r = await new RestClientV5(
          { key: apiKey, secret: apiSecret },
          opts,
        ).submitOrder({
          category: "spot",
          symbol,
          side: side === "buy" ? "Buy" : "Sell",
          orderType: "Limit",
          price,
          qty: size,
        });
        return r.retCode === 0 && !!r.result.orderId;
      }
      case "gateio":
        return !!(
          await new Gate(auth, opts).submitSpotOrder({
            currency_pair: symbol,
            account: "spot",
            side,
            type: "limit",
            price,
            amount: size,
          })
        ).id;
      case "kucoin":
        return !!(
          await new Kucoin(
            { ...auth, apiPassphrase: pass },
            opts,
          ).submitHFOrder({ symbol, side, type: "limit", price, size })
        ).data.orderId;
      case "coinbase":
        return (
          (
            await new CBAdvancedTradeClient(auth, opts).submitOrder({
              product_id: symbol,
              side: upper,
              order_configuration: {
                limit_limit_gtc: {
                  base_size: size,
                  limit_price: price,
                  post_only: false,
                },
              },
            })
          ).success === true
        );
      case "kraken":
        return !!(
          await new Kraken(auth, opts).submitOrder({
            pair: symbol,
            type: side,
            ordertype: "limit",
            price,
            volume: size,
          })
        ).result.txid?.length;
      case "htx":
        return !!(
          await new Htx(auth, opts).submitOrder({
            "account-id": account,
            symbol,
            type: side === "buy" ? "buy-limit" : "sell-limit",
            price,
            amount: size,
          })
        ).data;
      case "okx":
        return (
          (
            await new Okx({ ...auth, apiPass: pass }, opts).submitOrder({
              instId: symbol,
              tdMode: "cash",
              side,
              ordType: "limit",
              px: price,
              sz: size,
            })
          )[0].sCode === "0"
        );
      case "bitget":
        return !!(
          await new RestClientV2(
            { ...auth, apiPass: pass },
            opts,
          ).spotSubmitOrder({
            symbol,
            side,
            orderType: "limit",
            force: "gtc",
            price,
            size,
          })
        ).data.orderId;
    }
  };
}
