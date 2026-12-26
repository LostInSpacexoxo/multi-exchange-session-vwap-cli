export class InputError extends Error {}
export type Trade = { time: number; price: number; volume: number };
export type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};
export type Sample = Trade | Candle;
export type Series = {
  exchange: string;
  market: string;
  symbol: string;
  samples: Sample[];
};
export type AnalysisOptions = {
  now?: number;
  session?: string;
  anchor?: string;
  bands?: number[];
};
const presets: Record<string, string> = {
  "utc-day": "00:00-24:00",
  asia: "00:00-08:00",
  london: "07:00-16:00",
  ny: "13:00-22:00",
};
const day = 86400000;
function checkTime(t: number) {
  if (!Number.isSafeInteger(t) || !Number.isFinite(new Date(t).valueOf()))
    throw new InputError("Invalid millisecond timestamp");
}
export function timestamp(iso: string) {
  const match =
    /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.exec(
      iso,
    );
  const t = Date.parse(iso);
  if (
    !match ||
    !Number.isFinite(t) ||
    new Date(match[1]).toISOString().slice(0, 10) !== match[1]
  )
    throw new InputError("Expected an ISO timestamp with time zone");
  return t;
}
export function sessionWindow(session: string, now = Date.now()) {
  checkTime(now);
  const value = Object.hasOwn(presets, session) ? presets[session] : session;
  const m = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (session === "utc-day") {
    const start = Math.floor(now / day) * day;
    return { start, end: start + day };
  }
  if (!m)
    throw new InputError(
      "Expected utc-day, asia, london, ny or HH:MM-HH:MM UTC",
    );
  const a = (+m[1] * 60 + +m[2]) * 60000,
    b = (+m[3] * 60 + +m[4]) * 60000;
  if (a === b) throw new InputError("Empty session");
  const start = Math.floor((now - a) / day) * day + a;
  return { start, end: start + ((b - a + day) % day) };
}
export function period({
  session = "utc-day",
  anchor,
  now = Date.now(),
  bands = [1, 2, 3],
}: AnalysisOptions) {
  validateBands(bands);
  const window = sessionWindow(session, now);
  if (anchor !== undefined && anchor !== "high" && anchor !== "low") {
    const start = timestamp(anchor);
    if (start > now) throw new InputError("Anchor is in the future");
    return { start, end: now + 1 };
  }
  return { ...window, end: Math.min(now + 1, window.end) };
}
function validateBands(bands: number[]) {
  if (
    !bands.length ||
    new Set(bands).size !== bands.length ||
    bands.some((n) => ![1, 2, 3].includes(n))
  )
    throw new InputError("Use distinct bands from 1,2,3");
}
export function validateSample(s: Sample) {
  checkTime(s.time);
  const prices = "price" in s ? [s.price] : [s.open, s.high, s.low, s.close];
  if (
    prices.some((p) => !Number.isFinite(p) || p <= 0) ||
    !Number.isFinite(s.volume) ||
    s.volume < 0 ||
    ("high" in s &&
      (s.high < Math.max(s.open, s.close) || s.low > Math.min(s.open, s.close)))
  )
    throw new InputError("Invalid price or volume");
}
function lastPrice(s: Sample) {
  return "price" in s ? s.price : s.close;
}
export function calculateVwap(
  samples: readonly Sample[],
  bands = [1, 2, 3],
  currentPrice?: number,
) {
  validateBands(bands);
  let volume = 0,
    vwap = 0,
    m2 = 0,
    first = Infinity,
    last = -Infinity,
    current = 0,
    count = 0;
  // Weighted Welford recurrence avoids cancellation near a large mean.
  for (const s of samples) {
    validateSample(s);
    if (!s.volume) continue;
    const price = "price" in s ? s.price : (s.high + s.low + s.close) / 3;
    volume += s.volume;
    const delta = price - vwap;
    vwap += delta * (s.volume / volume);
    m2 += s.volume * delta * (price - vwap);
    first = Math.min(first, s.time);
    if (s.time >= last) {
      current = lastPrice(s);
      last = s.time;
    }
    count++;
  }
  if (!volume) throw new InputError("No positive volume");
  current = currentPrice ?? current;
  const variance = Math.max(0, m2 / volume),
    sigma = Math.sqrt(variance);
  const distanceBps = ((current - vwap) * 10000) / vwap;
  const zScore = sigma ? (current - vwap) / sigma : null;
  if (
    current <= 0 ||
    ![
      volume,
      vwap,
      variance,
      current,
      distanceBps,
      zScore ?? 0,
      vwap + 3 * sigma,
    ].every(Number.isFinite)
  )
    throw new InputError("Invalid VWAP inputs");
  return {
    count,
    first,
    last,
    volume,
    current,
    vwap,
    variance,
    sigma,
    zScore,
    distanceBps,
    bands: bands.map((level) => ({
      level,
      lower: vwap - level * sigma,
      upper: vwap + level * sigma,
    })),
  };
}
function select(
  samples: Sample[],
  start: number,
  end: number,
  anchor?: string,
) {
  const selected = samples
    .filter((s) => {
      validateSample(s);
      return s.time >= start && s.time < end && s.volume > 0;
    })
    .sort((a, b) => a.time - b.time);
  if (!selected.length || (anchor !== "high" && anchor !== "low"))
    return selected;
  const value = (s: Sample) => ("price" in s ? s.price : s[anchor]);
  const extreme = selected.reduce((a, b) =>
    (anchor === "high" ? value(b) > value(a) : value(b) < value(a)) ? b : a,
  );
  return selected.filter((s) => s.time >= extreme.time);
}
export function analyze(series: Series[], options: AnalysisOptions = {}) {
  const now = options.now ?? Date.now();
  const window = period({ ...options, now });
  const excluded: string[] = [];
  const pooled: Sample[] = [];
  let weighted = 0,
    total = 0;
  const venues = series.flatMap(({ samples, ...info }) => {
    const selected = select(samples, window.start, window.end, options.anchor);
    if (!selected.length) {
      excluded.push(info.exchange);
      return [];
    }
    // A completed session fixes the benchmark while the latest quote can move.
    const latest = samples.reduce(
      (last, s) =>
        s.time <= now && s.time >= last.time && s.volume > 0 ? s : last,
      selected[selected.length - 1],
    );
    const stats = calculateVwap(selected, options.bands, lastPrice(latest));
    pooled.push(...selected);
    total += stats.volume;
    weighted += stats.volume * stats.current;
    return [{ ...info, ...stats }];
  });
  if (!venues.length)
    throw new InputError(
      "No volume in window. Increase --limit or choose another session.",
    );
  const composite = calculateVwap(pooled, options.bands, weighted / total);
  const mean = venues.reduce((sum, v) => sum + v.vwap, 0) / venues.length;
  const dispersion = Math.sqrt(
    venues.reduce((sum, v) => sum + (v.vwap - mean) ** 2, 0) / venues.length,
  );
  return {
    window,
    anchor: options.anchor ?? null,
    venues,
    excluded,
    composite,
    dispersion,
    dispersionBps: (dispersion * 10000) / mean,
  };
}
