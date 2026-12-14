<h1 align="center">libtraderepublic</h1>

<p align="center">
  Parse Trade Republic's official <strong>transaction CSV export</strong> into a typed, extensible domain model.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/libtraderepublic"><img src="https://img.shields.io/npm/v/libtraderepublic?logo=npm&logoColor=white&color=cb3837" alt="npm version"></a>
  <a href="https://github.com/aritzmmartinez/libtraderepublic/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/aritzmmartinez/libtraderepublic/ci.yml?branch=main&logo=github&label=CI" alt="CI status"></a>
  <a href="https://www.npmjs.com/package/libtraderepublic"><img src="https://img.shields.io/npm/types/libtraderepublic?logo=typescript&logoColor=white" alt="TypeScript types included"></a>
  <a href="LICENSE"><img src="https://img.shields.io/npm/l/libtraderepublic?color=blue" alt="MIT licence"></a>
</p>

<p align="center">
  <a href="#install">Install</a>
  ·
  <a href="#quick-start">Quick start</a>
  ·
  <a href="#the-result">The result</a>
  ·
  <a href="#domain-model">Domain model</a>
  ·
  <a href="#extensibility">Extensibility</a>
  ·
  <a href="SCHEMA.md">Schema notes</a>
  ·
  <a href="CHANGELOG.md#migrating-from-02">Migrating from 0.2</a>
</p>

---

> **libtraderepublic** is an independent, community-maintained project. It is
> **not affiliated with, endorsed by, or officially supported by Trade Republic
> Bank GmbH**. It parses the transaction CSV that Trade Republic itself lets
> you export from your own account — no login, no scraping, no access to your
> credentials or account.

Trade Republic launched an official transaction CSV export in April 2026. This
library turns that file into typed movements, and nothing else: you download the
CSV by hand from the app, you hand it the text.

- **Exact money.** Amounts are `decimal.js` under a `Money` wrapper, built only
  from the raw cell text. Never a JavaScript `number`.
- **No assumed precision.** The file writes 6 decimals on cash rows and 2 on
  trading rows; `amount.raw` is the exact cell, byte for byte.
- **Typed model.** A discriminated union on `kind`, so an added movement type
  breaks every incomplete `switch` at compile time.
- **Lenient parsing.** A row with a `type` this version does not know becomes an
  `unknown` movement with the whole row attached. Nothing is dropped silently:
  a row that gives no movement is always named in `issues`.
- **Header drift is data, not a crash.** A new or missing column is reported in
  `issues`; the other 22 still parse.
- **Extensible.** Teach the parser a new type by composing over the built-in
  classifier — no fork, no patch.
- **Isomorphic.** The main entry point imports no `node:` builtins; it runs in a
  browser, a worker or a Node process.
- **No dialects needed.** Trade Republic's `type` column is a machine
  identifier in fixed English, not a localised label — see
  [why](#why-there-is-no-dialect-layer).

## Install

```sh
pnpm add libtraderepublic
npm install libtraderepublic
yarn add libtraderepublic
```

ESM only. There is no CommonJS build; use `import`, not `require`.

| Import                  | Contents                                             | Requires |
|-------------------------|------------------------------------------------------|----------|
| `libtraderepublic`      | Parser, schema, classifiers, `Money`, all types       | Nothing — isomorphic |
| `libtraderepublic/node` | The above, plus `parseTransactionsFile`               | Node ≥ 22 (`node:fs/promises`) |

### Entry points

The split exists so a browser bundle never pulls a Node builtin in. Everything
in `libtraderepublic` takes CSV *text*: where that text came from — a `<input
type="file">`, a `fetch`, a database column — is your problem, not the library's.
`libtraderepublic/node` re-exports the whole isomorphic API and adds a single
convenience that reads from disk, so a Node consumer only ever needs the one
import.

## Quick start

```ts
import { parseTransactionsCsv } from "libtraderepublic";

const { records, movements, issues } = parseTransactionsCsv(csvText);

console.log(`${records.length} rows, ${issues.length} issues`);

for (const movement of movements) {
  switch (movement.kind) {
    case "buy":
      console.log(movement.isin, movement.shares.toFixed(), movement.amount.raw);
      break;
    case "card":
      console.log(movement.merchant, movement.originalAmount?.currency ?? "EUR");
      break;
    case "sell":
      console.log(movement.isin, movement.shares.toFixed(), movement.amount.raw);
      break;
    case "dividend":
      console.log(movement.isin, movement.amount.raw, movement.fxRate?.toFixed() ?? "EUR");
      break;
    case "transfer":
      console.log(movement.direction, movement.counterpartyName);
      break;
    case "direct-debit":
      console.log("direct debit", movement.amount.raw);
      break;
    case "interest":
    case "saveback":
    case "top-up":
      console.log(movement.amount.raw, "tax:", movement.tax?.raw ?? "none");
      break;
    case "coupon":
    case "private-market-payment":
    case "corporate-action-cash":
      console.log(movement.isin, movement.amount.raw);
      break;
    case "corporate-action":
    case "private-market-trade":
      console.log(movement.isin, movement.shares.toFixed());
      break;
    case "unknown":
      // Never dropped. `movement.raw` is the whole row.
      console.log("unclassified:", movement.category, movement.type);
      break;
  }
}
```

### From a file (Node)

```ts
import { parseTransactionsFile } from "libtraderepublic/node";

const result = await parseTransactionsFile("./transactions.csv");
```

### Getting the file

In the Trade Republic app: your profile → transactions → export. You get one CSV,
and that is the only input this library takes.

The menu labels above are given in English for readability; they were followed in
a non-English account, so the exact English wording is unverified — the same
verified/unverified distinction this project applies to the `type` values.

## The result

```ts
interface ParseResult {
  records: RawRow[];
  movements: Movement[];
  issues: Issue[];
}
```

| Field       | Contents |
|-------------|----------|
| `records`   | Every row that validated as 23 string cells, in file order, untouched apart from trimming. A row with the wrong number of fields is not one of them. |
| `movements` | One typed movement per record, in the same order. Unrecognised rows are `kind: "unknown"`, not gaps. A record whose cells could not be read has no movement, so `movements` can be shorter than `records` — do not index one by the other. |
| `issues`    | Everything worth telling you about. Never fatal on its own. |

Parsing is lenient on purpose. `parseTransactionsCsv` does not throw on a row it
cannot make sense of, because a broker export is a historical record: losing one
line silently is worse than reporting it and carrying on. The only thing that
can remove a row from `movements` is a cell that cannot be read at all (a
non-numeric amount on a recognised type, an unparseable timestamp), a row with
the wrong number of fields, or a conflicting repeated id — and that row is
always in `issues`.

**Strict pieces, tolerant pipeline.** The primitives *do* throw:
`Money.parse("1,5", "EUR")` is a `TypeError`, and so is a `datetime` that is not
ISO 8601 with a `Z` or `±hh:mm` offset. That is deliberate — a bad amount must never turn into a silent zero.
`parseTransactionsCsv` catches those throws per row and records them as
`invalid-row`, so strictness at the cell level never costs you the other
rows. `classify` called directly is the strict layer, and will throw; the parser
is the tolerant one.

Every issue's `line` counts the header as line 1 and each data row after it,
not physical lines: empty lines are skipped and not counted, and a quoted cell
that spans several lines is still one line.

| `Issue.code`     | Means |
|------------------|-------|
| `unknown-type`   | A `category\|type` pair this version does not classify. The movement is in `movements` as `unknown`. |
| `invalid-row`    | A recognised type had an unusable cell. `reason` says which rule it broke (see below). |
| `duplicate-id`   | Two or more rows share a `transaction_id` but differ. None of them gives a movement; `lines` names every one. Identical repeats are read once, with no issue. |
| `unknown-column` | The header carries a column this version does not know — the export format may have moved. |
| `missing-column` | A column this version expects is absent from the header. |
| `malformed-csv`  | The CSV reader could not parse the line, or the line has the wrong number of fields. Its cells would be shifted into the wrong columns, so it gives no movement and is not in `records`. |

`invalid-row` carries a `reason`:

| `reason`           | Means |
|--------------------|-------|
| `invalid-date`     | `datetime` is not ISO 8601 with a `Z` or `±hh:mm` offset. |
| `invalid-number`   | An amount or quantity is not a number (`1,50`, or empty where one is required). |
| `missing-currency` | The row has an amount, fee or tax but no `currency`. |
| `invalid-cells`    | The row's cells are not plain text, so it cannot be read at all. |
| `unexpected`       | Anything else a classifier threw, including a custom one. |

**The list can grow in a minor version.** Keep a `default` branch when you
switch on `reason`; its type is written so that an exhaustive switch does not
compile. A custom classifier can set a reason of its own by throwing a
`CellError` (a `TypeError` with a `reason`), as `Money.parse` and `decimal` do.

## Supported types

`category` + `type` is the discriminator, and for a few types `asset_class` too.
Status: **verified** = seen in a real export; **reported** = read by another
parser, not seen here; **unverified** = expected, never seen. See
[SCHEMA.md](./SCHEMA.md) for each combination.

| `category\|type` (`asset_class`)                     | `kind`                   | Status |
|------------------------------------------------------|--------------------------|--------|
| `TRADING\|BUY`, `TRADING\|SELL`                       | `buy`, `sell`            | Verified (bond sale unverified) |
| `TRADING\|BUY` (`PRIVATE_FUND`)                       | `private-market-trade`   | Verified (sale unverified) |
| `CASH\|CARD_TRANSACTION`, `…_INTERNATIONAL`           | `card`                   | Verified |
| `CASH\|TRANSFER_INSTANT_INBOUND`, `…_OUTBOUND`        | `transfer`               | Verified |
| `CASH\|TRANSFER_INBOUND`                              | `transfer`               | Verified |
| `CASH\|TRANSFER_DIRECT_DEBIT_INBOUND`                 | `direct-debit`           | Verified |
| `CASH\|CUSTOMER_INPAYMENT`                            | `top-up`                 | Verified |
| `CASH\|INTEREST_PAYMENT`                              | `interest`               | Verified |
| `CASH\|INTEREST_PAYMENT` (`BOND`, or with an ISIN)    | `coupon`                 | Verified |
| `CASH\|DIVIDEND`                                      | `dividend`               | Verified |
| `CASH\|BENEFITS_SAVEBACK`                             | `saveback`               | Verified |
| `CASH\|PRIVATE_MARKET_BUY`                            | `private-market-payment` | Verified |
| `CORPORATE_ACTION\|FINAL_MATURITY`, `…\|INTERMEDIATE_SECURITIES_DISTRIBUTION`, `…\|LIQUIDATION_DIVIDEND` | `corporate-action` | Verified |
| `CASH\|FINAL_MATURITY`, `CASH\|LIQUIDATION_PROCEEDS`  | `corporate-action-cash`  | Verified |
| anything else                                         | `unknown`                | — |

A new `CORPORATE_ACTION` subtype stays `unknown` on purpose, so it surfaces in
`issues` before anyone books it. Promoting one is a one-line change plus a
fixture row, or use a [custom classifier](#a-custom-classifier) today without
waiting for a release.

### Why there is no dialect layer

Broker exports usually need one: when a file writes human-readable labels, the
same event reads differently depending on the account's language, and the parser
has to work out which localisation it is looking at before it can classify
anything.

Trade Republic's does not. `type` is `ALL_CAPS_SNAKE_CASE` in fixed English and
does not follow the account's language setting, and the decimal separator is
always `.`. There is no header-language detection and no label normalisation to
do here. The entire "unknown" surface is one thing: a `type` this version has not
been taught yet — which is exactly what the `unknown` kind is for.

## Domain model

### Movements

One movement per CSV row, discriminated on `kind`:

- `buy` — instrument purchase, with `isin`, `name`, `assetClass`, `shares`, `price`, `accruedInterest` (bonds only, see [Bonds](#bonds))
- `sell` — instrument sale, same shape as `buy`; `shares` is negative and `amount` positive, straight from the file
- `card` — card payment, with `merchant`, `international`, `originalAmount`, `fxRate`, `mccCode`
- `dividend` — cash distribution, with `isin`, `name`, `assetClass`, `shares`; `originalAmount`/`fxRate` only for non-EUR instruments; withholding in `tax`; `amount` can be negative
- `transfer` — SEPA movement, with `direction` (from the sign of `amount`, never from the type), `instant`, `counterpartyName`, `counterpartyIban`, `paymentReference`
- `direct-debit` — SEPA direct debit; always money out, so no `direction`. Creditor is only in `description`
- `interest` — interest on the account balance only; a bond coupon is `coupon`
- `saveback` — Trade Republic's card-spending rebate, with `isin` (`null` when the row has none) and withholding in `tax`
- `top-up` — money loaded into the account by card; `amount` and `fee` exactly as the file writes them. `amount` is what was charged to the card; what reaches the account is `amount` + `fee` (`amount` 50.50 with `fee` -0.50 credits 50.00)
- `coupon` — a bond coupon, with `isin`, `name`, `assetClass`; withholding in `tax` when there is any
- `corporate-action` — securities in or out by ISIN, with `action` (Trade Republic's subtype, e.g. `FINAL_MATURITY`), signed `shares`, and `amount` usually `null`
- `corporate-action-cash` — the money that goes with a corporate action, with `isin` and the same `action`
- `private-market-payment` — the prepayment of a private-markets order, with `isin`, `amount` and `fee`
- `private-market-trade` — the units allotted later, with `side`, `isin`, `shares`, `price`, and `amount` `null`: the money already moved in the payment
- `unknown` — anything else, with `category`, `type`, and the whole row in `raw`

Every movement carries `id` (the export's UUIDv7 `transaction_id`, a good
deduplication key), `datetime`, `amount`, `fee`, `tax`, `description` and `raw`.

The union is exhaustive, so this is checked at compile time:

```ts
function label(movement: Movement): string {
  switch (movement.kind) {
    case "buy":          return `Bought ${movement.shares.toFixed()} × ${movement.name}`;
    case "sell":         return `Sold ${movement.shares.abs().toFixed()} × ${movement.name}`;
    case "card":         return `Card: ${movement.merchant}`;
    case "dividend":     return `Dividend from ${movement.name}`;
    case "transfer":     return `Transfer ${movement.direction}`;
    case "direct-debit": return "Direct debit";
    case "interest":     return "Interest";
    case "saveback":     return "Saveback";
    case "top-up":       return "Card top-up";
    case "coupon":       return `Coupon from ${movement.isin}`;
    case "corporate-action":      return `${movement.action}: ${movement.shares.toFixed()} × ${movement.isin}`;
    case "corporate-action-cash": return `${movement.action}: cash for ${movement.isin}`;
    case "private-market-payment": return `Private markets payment for ${movement.isin}`;
    case "private-market-trade":   return `Private markets ${movement.side} of ${movement.isin}`;
    case "unknown":      return `Unclassified ${movement.type}`;
    // Add a kind and TypeScript points at this function.
  }
}
```

Amounts keep the file's sign: money out is negative (buys, card payments,
outgoing transfers, direct debits), money in is positive (interest, saveback,
incoming transfers, sell proceeds). The side never has to be inferred from the
description. Some kinds carry no fixed sign — a `card` refund is positive, a
`dividend` correction is negative (with its withholding positive), and a
`TRANSFER_INSTANT_INBOUND` can be a debit — so branch on `amount.isNegative`,
not on `kind` or `type`, when you need the direction.

### Bonds

A bond trade is a `buy` or `sell` with `assetClass: "BOND"`, but two columns
mean something else:

- `shares` is the **nominal** bought, in the bond's currency.
- `price` is the price **per unit of nominal**, as a fraction: `0.99` is 99 %.
- `amount` is nominal × price **plus the interest accrued** since the last
  coupon, which has no column of its own. The fee is apart, in `fee`.
- `name` is the maturity (for example `Juni 2028`), not the issuer. The issuer
  is only in `description`, as free text; the library does not extract it.

`accruedInterest` is that difference, derived: |amount| minus nominal × price
rounded to cents, with the sign of `amount`. Because amount is itself rounded to
cents, it can be one cent off. It is `null` on every other asset class.

```ts
for (const m of movements) {
  if (m.kind === "buy" && m.assetClass === "BOND") {
    const clean = m.shares.times(m.price.value).toDecimalPlaces(2);
    console.log(`nominal ${m.shares.toFixed()} at ${m.price.value.times(100).toFixed()} %`);
    console.log(`clean ${clean.toFixed(2)}, accrued ${m.accruedInterest?.raw}`);
  }
  if (m.kind === "coupon") console.log("coupon", m.isin, m.amount.raw, m.tax?.raw);
  if (m.kind === "corporate-action" && m.action === "FINAL_MATURITY") {
    console.log("matured", m.isin, m.shares.toFixed()); // nominal out
  }
  if (m.kind === "corporate-action-cash" && m.action === "FINAL_MATURITY") {
    console.log("repaid", m.isin, m.amount.raw); // money in
  }
}
```

A maturity is two rows: the securities out (`corporate-action`, no money and no
currency) and the money in (`corporate-action-cash`). They share the ISIN and
`date`, not `datetime`.

### Pairing savebacks

A saveback is paid out as cash and then invested in a separate `buy`.
`pairSavebacks` finds which buy each saveback paid for, with the same rule as
Quoin: a buy 0 to 7 days later, of the saveback's ISIN when it has one, for the
saveback's amount minus its withholding, and only pairs unique on both sides. It
is a pure function over the movements; `parseTransactionsCsv` does not call it.

```ts
import { pairSavebacks, parseTransactionsCsv } from "libtraderepublic";

const { movements } = parseTransactionsCsv(csvText);
const pairs = pairSavebacks(movements); // Map<savebackId, buyId>

for (const m of movements) {
  if (m.kind === "saveback" && !pairs.has(m.id)) {
    console.log("saveback not reinvested (yet):", m.id);
  }
}
```

### Transactions

Not yet. Grouping related rows into composite transactions (a trade and its fee,
a dividend and its withholding) is a v2 question, and one worth answering against
more real exports than the sample this schema was verified on. Today the library
gives you rows as movements, faithfully, and leaves the grouping to you.

## Money

`Money` exists to make one class of bug impossible: a broker amount held in a
JavaScript `number`.

```ts
import { Money, decimal, maybeDecimal } from "libtraderepublic";

const amount = Money.parse("-120.26", "EUR");

amount.raw;          // "-120.26" — exactly what the cell said
amount.value;        // Decimal, for arithmetic
amount.currency;     // "EUR"
amount.isNegative;   // true
amount.abs().raw;    // "120.26"
amount.toJSON();     // { amount: "-120.26", currency: "EUR" }

Money.maybe("", "EUR");   // null — the empty cell TR writes when a column does not apply
Money.parse("1,5", "EUR"); // throws: the export is not localised, a comma is a bug

decimal("1.2345678900");    // Decimal, for the non-currency columns (shares, fx_rate)
maybeDecimal("");           // null, same empty-cell rule as Money.maybe
```

### `decimal()` vs `Decimal`

Both are exported and they are not interchangeable:

- **`decimal(text)`** is the one to use on CSV cells. It rejects an empty or
  non-numeric string with a `TypeError` instead of producing `NaN`, so a bad
  `shares` cell becomes an `invalid-row` issue rather than a quantity nobody
  can trust. `maybeDecimal(text)` is the same check, returning `null` for the
  empty cell.
- **`Decimal`** is the `decimal.js` class itself, re-exported so you can do
  arithmetic on `movement.shares` or `amount.value`, write an `instanceof`
  check, or configure the library's precision — without adding `decimal.js` to
  your own dependencies and risking a second copy.

Rule of thumb: text from the file goes through `decimal()`; values already
parsed by this library are `Decimal` and you use it directly.

There is no public constructor: a `Money` can only come from the CSV text via
`Money.parse`. `toString()` returns `raw`, so an amount round-trips back to the
file byte for byte — which matters, because Trade Republic writes `500.000000`
in a cash row and `-120.26` in a trading row and neither count is safe to assume.

Arithmetic lives on `.value`, deliberately: summing money is a portfolio
question, not a parsing one.

## Extensibility

### A custom classifier

`parseTransactionsCsv` takes a classifier. Compose over the built-in one and
anything you do not handle falls through to the default — including, still, the
`unknown` fallback:

```ts
import { classify, parseTransactionsCsv, Money, decimal } from "libtraderepublic";
import type { Movement, RawRow } from "libtraderepublic";

function classifyWithLiquidation(row: RawRow): Movement {
  if (row.category === "CORPORATE_ACTION" && row.type === "LIQUIDATION_PROCEEDS") {
    return {
      ...classify(row), // id, datetime, fee, tax, description, raw
      kind: "sell",     // map it onto a shape you already handle
      isin: row.symbol,
      name: row.name,
      assetClass: row.asset_class,
      shares: decimal(row.shares),
      price: Money.parse(row.price, row.currency),
      amount: Money.parse(row.amount, row.currency),
      accruedInterest: null,
    };
  }
  return classify(row);
}

const result = parseTransactionsCsv(csvText, { classify: classifyWithLiquidation });
```

This is the supported way to run ahead of the library: you get a type mapped
today, and when it lands upstream you delete your wrapper.

### Reading the raw row

Every movement — `unknown` included — carries `raw`, the validated row. Nothing
in the CSV is unreachable because the classifier did not model it yet:

```ts
for (const movement of result.movements) {
  if (movement.kind === "unknown") {
    console.log(movement.type, movement.raw.symbol, movement.raw.shares);
  }
}
```

### Validating your own shapes

The Zod schemas are exported, so a consumer's own boundary can reuse them
instead of redeclaring the format:

```ts
import { rawRowSchema, movementSchema, CSV_COLUMNS } from "libtraderepublic";
```

Zod is the single source of truth here — every TypeScript type in this library is
`z.infer` of a schema, never a hand-written twin that can drift from it.

## Notes & caveats

- **Timestamps.** `datetime` must carry an offset, `Z` or `±hh:mm`: without one,
  `new Date` reads it in the machine's local zone and the same file gives
  different instants on different machines, so such a row is an `invalid-row`.
  The fraction comes with 6, 3 or no digits; `Date` keeps three, so it is
  truncated to milliseconds, and the full original string stays in
  `raw.datetime`.
- **`date` is not `datetime`'s UTC day.** It can be the day in German local
  time, and on corporate actions and some dividends it is an earlier date (the
  value date), days before `datetime`. It is left as
  text in `raw.date`; use `datetime` for the instant.
- **Repeated rows.** Two exports whose periods overlap can be joined and parsed
  as one: a row repeated byte for byte (same `transaction_id`, same cells) is
  read once, silently. A `transaction_id` repeated with different cells gives
  no movement at all and a `duplicate-id` issue, since there is no telling which
  copy is right.
- **Savings plans are indistinguishable.** A recurring savings-plan purchase is
  written as an ordinary `type=BUY`. The only signal is prose in `description`.
  This library does not infer it — a guess dressed up as a field is worse than an
  absent field.
- **Row order is file order.** `movements` follows `records`, but a row that
  failed to classify has no movement, so the two arrays are not index-aligned —
  match them on `movement.raw` or `movement.id`, never on position. The
  export is roughly chronological, but nothing here re-sorts it.
- **Format stability.** The schema was verified against a real export downloaded
  in April 2026, the month the export launched. It may still evolve — that is why
  header drift is an `issue` and not an exception.
- **Dependencies.** `decimal.js`, `papaparse`, `zod`. Nothing else.

## Development

```sh
pnpm install
pnpm test
pnpm run verify   # lint + typecheck + build + test
```

The test fixture at `test/fixtures/transactions.csv` is entirely **synthetic**:
invented ISINs, invented amounts, invented counterparties, at least one row per
verified type plus one deliberately unrecognised `CORPORATE_ACTION` row. Every
test runs twice, with `TZ=UTC` and with `TZ=Europe/Madrid`. No real
export, and no real portfolio data, is in this repository or ever should be. It
pins the inconsistent-precision case (6 decimals on cash, 2 on trading) as an
invariant, and pins the verified odd cases too — a negative `dividend`, a
`sell` with negative `shares` — so a future refactor cannot quietly normalise
them away.

Hit a `type` this library reports as `unknown`? Open an issue with the
`category|type` pair and a **synthetic** row showing the column layout. Please
never paste a real export.

## Licence

MIT — see [LICENSE](./LICENSE).
