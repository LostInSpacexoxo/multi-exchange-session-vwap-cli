# Session VWAP v0.1.0

## Goal
Ship a strict Node 20+ TypeScript ESM CLI and library for keyless, multi-venue VWAP analytics and bounded limit order planning.

## Decisions
- Use the ten requested SDKs directly for candles, trades and signed orders. Preserve their default attribution. Route tests to local mocks. Keep production access disabled during development.
- Use UTC half-open windows and explicit ISO or period extreme anchors. Weight HLC3 candle prices or individual trades by base volume. Merge observations for the composite and report population dispersion across venue VWAPs. Show coverage and isolate failures.
- Use the latest bounded snapshot and flag late starts. Keep the latest observed price for comparisons even after the session closes. Evaluate swing anchors separately per venue. Assume USD, USDC and USDT parity for composites and caps.
- Default to spot except Hyperliquid perpetuals. Offer explicit market selection for reads. Use each venue’s default market for orders.
- Plan at most three rounded, single-venue limit orders with a combined cap of USD 100. Require explicit live intent, credentials and validated instrument constraints before submission. Never persist credentials or print raw SDK errors.

## Acceptance criteria
- All ten venues support keyless reads using native symbol conventions, including supported perpetual markets. The CLI provides offline help, exchange listing, VWAP, comparison and planning, with table, JSON and CSV reports.
- Package includes declarations, executable, MIT license and usage, attribution and risk documentation. Installation has no lifecycle side effects.

## Test plan
Cover math and boundaries, input validation, adapters, formatting, CLI and order safeguards offline. Inspect locally intercepted SDK-signed requests across all ten venues. Run typecheck, lint, build, offline tests, the disabled live gate and packed install smoke tests. Provide a separate opt-in public-only test for all venues.
