# Tests

Plain Node scripts, no dependencies. Run all suites before deploying a backend or frontend change:

```
node tests/run-all.cjs
```

| Suite | What it checks |
| --- | --- |
| `backend.test.cjs` | 42 security and flow checks against `backend/Code.gs` + `backend/SignalGenerator.gs` on a mock of Apps Script: removed actions, session auth, plan spoofing, Paystack verification (amount, currency, payer email, reference reuse), OTP hashing, cooldown and lockout, cancel, logout, delete, expiry, admin key, enterprise form |
| `signal-validation.test.cjs` | `validateTradeLevels`: SL/TP present and on the correct side of entry, R:R at least 1:1, R:R and pips computed from prices |
| `frontend.test.cjs` | `renderSignalCard` in `assets/js/main.js`: escaping of AI and sheet text, pips display, tip cards |

`backend/` is gitignored, so the two backend suites skip themselves when those files are missing. To test other copies of the backend files:

```
node tests/backend.test.cjs path/to/Code.gs path/to/SignalGenerator.gs
```

`tests/` is listed in `.vercelignore`, so it is not published with the site.

## Phase 1 API tests (`tests/v2/`)

TypeScript tests for the new API, run with Vitest:

```
npm install
npm test
```

`tests/v2/schema.test.ts` applies the real migrations in `drizzle/` to an in-process Postgres (PGlite) and checks the database rejects bad data on its own: duplicate emails in any letter case, replayed payment references, duplicate webhook events, a second current subscription, Premium without an end date, more than one pending login code, and trade signals without valid SL/TP or with reward smaller than risk.
