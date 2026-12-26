import type { plan } from "./planner.js";
import type { report } from "./markets.js";
export type Format = "table" | "json" | "csv";
type Cell = string | number | boolean | null;
type Row = Record<string, Cell>;
function csv(value: Cell) {
  const s = String(value ?? "");
  return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
}
function display(value: Cell) {
  return typeof value === "number"
    ? String(Number(value.toPrecision(9)))
    : String(value ?? "-");
}
export function rowsText(rows: Row[], format: Format) {
  if (format === "json") return JSON.stringify(rows, null, 2);
  if (!rows.length) return "";
  const headers = Object.keys(rows[0]);
  const matrix = [
    headers,
    ...rows.map((row) => headers.map((key) => row[key])),
  ];
  if (format === "csv")
    return matrix.map((row) => row.map(csv).join(",")).join("\n");
  const cells = matrix.map((row) => row.map(display));
  const widths = headers.map((_, i) =>
    Math.max(...cells.map((row) => row[i].length)),
  );
  return cells
    .map((row) =>
      row
        .map((v, i) => v.padEnd(widths[i]))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}
type Report = Awaited<ReturnType<typeof report>>;
export function formatReport(
  result: Report,
  format: Format = "table",
  compare = false,
) {
  const { venues, composite, dispersionBps, dispersion } = result;
  const sorted = compare ? [...venues].sort((a, b) => a.vwap - b.vwap) : venues;
  if (format === "json")
    return JSON.stringify({ ...result, venues: sorted }, null, 2);
  const rows = [
    ...sorted,
    { exchange: "composite", symbol: "-", market: "-", ...composite },
  ].map((s) => {
    const row: Row = {
      exchange: s.exchange,
      symbol: s.symbol,
      market: s.market,
      count: s.count,
      volume: s.volume,
      current: s.current,
      vwap: s.vwap,
      bps: s.distanceBps,
      z: s.zScore,
      sigma: s.sigma,
    };
    if (compare) row.vsCompositeBps = (s.vwap / composite.vwap - 1) * 10000;
    if (!compare || format === "csv")
      for (const { level, lower, upper } of s.bands) {
        row["lower" + level] = lower;
        row["upper" + level] = upper;
      }
    if (format === "csv")
      Object.assign(row, {
        variance: s.variance,
        first: s.first,
        last: s.last,
        dispersion,
        dispersionBps,
      });
    return row;
  });
  const text = rowsText(rows, format);
  return format === "table"
    ? text +
        "\nVWAP dispersion: " +
        display(dispersion) +
        " (" +
        display(dispersionBps) +
        " bps)"
    : text;
}
export function formatPlan(
  result: Awaited<ReturnType<typeof plan>>,
  format: Format = "table",
) {
  if (format === "json") return JSON.stringify(result, null, 2);
  const { exchange, symbol, market, live, orders } = result;
  return rowsText(
    orders.map((order) => ({
      mode: live ? "LIVE" : "DRY-RUN",
      exchange,
      symbol,
      market,
      ...order,
    })),
    format,
  );
}
