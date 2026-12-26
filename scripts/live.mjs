import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

if (process.env.RUN_LIVE_TESTS !== "1") {
  console.error("Public network tests require RUN_LIVE_TESTS=1");
  process.exit(1);
}
execFileSync(process.execPath, ["node_modules/typescript/bin/tsc"], {
  stdio: "inherit",
});
const { exchanges, fetchMarket, calculateVwap } =
  await import("../dist/index.js");
for (const exchange of exchanges) {
  for (const source of ["candles", "trades"]) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const { samples, symbol } = await fetchMarket(exchange, {
          symbol: "BTC/USDT",
          source,
          limit: 10,
        });
        const stats = calculateVwap(samples);
        if (Math.abs(stats.last - Date.now()) > 3600000) throw new Error();
        console.log(exchange, symbol, source, stats.count, "ok");
        break;
      } catch {
        if (attempt === 3) {
          console.error(exchange, source, "failed");
          process.exitCode = 1;
        } else await delay(attempt * 1000);
      }
    }
  }
}
