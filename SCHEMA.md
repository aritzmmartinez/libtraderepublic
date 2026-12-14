# Trade Republic transaction CSV — schema notes

What this document is: the file format as observed, with each claim tagged by
how it is known:

- **Verified**: seen in a real export.
- **Reported**: read by another parser running against a real export (Quoin's
  Trade Republic adapter), but not seen in the exports checked here.
- **Unverified**: expected, never seen. The library reads it with the rules of
  the closest verified case, and the code never relies on more than that.

Trade Republic launched this official export in April 2026 and it may still
change. Nothing here is a specification — it is a field report. No row of a real
export is reproduced here or in the test fixtures.

## File shape (verified)

- Separator: comma. Fields wrapped in double quotes.
- Decimal separator: `.` — the file is **not** localised by account language.
- One header row, 23 columns.

## Columns (23, verified)

| #  | Column               | Description                                       | Notes |
|----|----------------------|---------------------------------------------------|-------|
| 1  | `datetime`           | Timestamp, ISO 8601 with offset                    | Always `Z` in the exports seen. The fraction has 6 digits, 3 digits, or none: never assume a length. See [Dates](#dates). |
| 2  | `date`               | `YYYY-MM-DD`                                      | **Not always `datetime`'s UTC day.** See [Dates](#dates). |
| 3  | `account_type`       | Only `DEFAULT` observed                           | |
| 4  | `category`           | `CASH`, `TRADING` or `CORPORATE_ACTION`            | |
| 5  | `type`               | `ALL_CAPS_SNAKE_CASE` enum, English, not localised | See [Combinations](#combinations). |
| 6  | `asset_class`        | Instrument class, empty on plain cash rows         | Seen: `STOCK`, `FUND`, `CRYPTO`, `BOND`, `PRIVATE_FUND`, `SYNTHETIC`, and empty. `SYNTHETIC` is used for intermediate securities in a corporate action (and, reported, for a physical-gold ETC). |
| 7  | `name`               | Merchant/counterparty (cash) or instrument name    | **On a bond, `name` is the maturity** (for example `Juni 2028`), not the issuer. |
| 8  | `symbol`             | ISIN                                               | Filled whenever the row is about an instrument, cash rows included (dividend, coupon, saveback, maturity). |
| 9  | `shares`             | Quantity, 10 decimals                              | On a bond, the nominal. |
| 10 | `price`              | Unit price, 10 decimals                            | On a bond, the price per unit of nominal, as a fraction (`0.99` = 99 %). |
| 11 | `amount`             | Signed amount, in `currency`                       | **6 decimals on CASH, 2 on TRADING.** Parse as a string. On trades it is shares × price; the fee is not in it. Empty on corporate-action rows and on a private-markets trade. |
| 12 | `fee`                | Commission, negative                               | Apart from `amount`. |
| 13 | `tax`                | Withholding                                        | Apart from `amount`, never folded in. Negative, except on a dividend correction. |
| 14 | `currency`           | Settlement currency                                | `EUR` in the exports seen. **Empty on `CORPORATE_ACTION` rows**, which carry no money. |
| 15 | `original_amount`    | Pre-FX amount                                      | On foreign-currency card payments and non-EUR dividends. Columns 15–17 come filled together. |
| 16 | `original_currency`  | Original currency                                  | |
| 17 | `fx_rate`            | Applied rate                                       | |
| 18 | `description`        | Free text                                          | Holds order and reservation ids, and a bond's issuer. |
| 19 | `transaction_id`     | UUIDv7                                             | Unique within one export. See [Repeated ids](#repeated-ids). |
| 20 | `counterparty_name`  | Counterparty on transfers                          | |
| 21 | `counterparty_iban`  | Counterparty IBAN                                  | |
| 22 | `payment_reference`  | SEPA payment reference                             | |
| 23 | `mcc_code`           | Merchant category code (ISO 18245)                 | Card payments only; empty on a refund. |

## Dates

`datetime` must carry an offset: `Z` or `±hh:mm`, the same rule as Zod's
`z.iso.datetime({ offset: true })`. A timestamp without one is read by
`new Date` in the local zone of whatever machine runs the code, so the same
file would give different instants on different machines. The library refuses
it: the row gives no movement and an `invalid-row` issue. The fraction is
truncated to milliseconds, which is all a `Date` holds; `raw.datetime` keeps the
full text.

`date` is not derived from `datetime` and can disagree with its UTC day:

- on most rows it is the day in German local time, so an event shortly after
  midnight there is a day ahead of `datetime`'s UTC day;
- on corporate actions, and on some dividends, it is an earlier date (the value
  or record date), which can be days before `datetime`.

The library does not parse `date`; it stays as text in `raw.date`.

## Sign convention (verified)

Money out is negative, money in positive, straight from the file. The side is
never inferred from `type` or from the description. Where the sign is not fixed:

- `CARD_TRANSACTION` can be positive: a refund, with `name` and `mcc_code`
  empty.
- `DIVIDEND` can be negative: a correction, with `tax` positive (the
  withholding given back).
- `TRANSFER_INSTANT_INBOUND` can be negative: a debit (seen on instant mobile
  payments). The library takes a transfer's `direction` from the sign.
- `TRANSFER_DIRECT_DEBIT_INBOUND` is always negative despite its name — a
  direct debit charges you. It is its own `direct-debit` kind, with no
  `direction`.

## Combinations

`category|type|asset_class`, and what the library returns for each.

| Combination | Status | `kind` |
|-------------|--------|--------|
| `TRADING\|BUY\|FUND`, `\|STOCK`, `\|CRYPTO` | Verified | `buy` |
| `TRADING\|SELL\|FUND`, `\|STOCK`, `\|CRYPTO` | Verified | `sell` |
| `TRADING\|BUY\|SYNTHETIC`, `TRADING\|SELL\|SYNTHETIC` | Reported | `buy`, `sell` |
| `TRADING\|BUY\|BOND` | Verified | `buy`, see [Bonds](#bonds) |
| `TRADING\|SELL\|BOND` (sale before maturity) | Unverified | `sell`, same rules as the buy |
| `TRADING\|BUY\|PRIVATE_FUND` | Verified | `private-market-trade`, see [Private markets](#private-markets) |
| `TRADING\|SELL\|PRIVATE_FUND` (sale or redemption) | Unverified | `private-market-trade` |
| `CASH\|CARD_TRANSACTION\|`, `CASH\|CARD_TRANSACTION_INTERNATIONAL\|` | Verified | `card` |
| `CASH\|TRANSFER_INSTANT_INBOUND\|`, `CASH\|TRANSFER_INSTANT_OUTBOUND\|` | Verified | `transfer`, `instant: true` |
| `CASH\|TRANSFER_INBOUND\|` | Verified | `transfer`, `instant: false` |
| `CASH\|TRANSFER_DIRECT_DEBIT_INBOUND\|` | Verified | `direct-debit` |
| `CASH\|CUSTOMER_INPAYMENT\|` | Verified | `top-up`; `amount` is what was charged to the card, and what reaches the account is `amount` + `fee` (`amount` 50.50 with `fee` -0.50 credits 50.00) |
| `CASH\|INTEREST_PAYMENT\|` | Verified | `interest` |
| `CASH\|INTEREST_PAYMENT\|BOND` | Verified | `coupon` |
| `CASH\|INTEREST_PAYMENT\|BOND` with withholding | Unverified | `coupon`, withholding in `tax` |
| `CASH\|DIVIDEND\|STOCK` | Verified | `dividend` |
| `CASH\|DIVIDEND\|FUND` (a distributing ETF) | Unverified | `dividend` |
| `CASH\|BENEFITS_SAVEBACK\|`, `CASH\|BENEFITS_SAVEBACK\|FUND` | Verified | `saveback`; `isin` is `null` when `symbol` is empty (as on the "Fixed income bonus") |
| `CASH\|PRIVATE_MARKET_BUY\|PRIVATE_FUND` | Verified | `private-market-payment` |
| `CORPORATE_ACTION\|FINAL_MATURITY\|BOND` | Verified | `corporate-action` |
| `CASH\|FINAL_MATURITY\|BOND` | Verified | `corporate-action-cash` |
| `CORPORATE_ACTION\|INTERMEDIATE_SECURITIES_DISTRIBUTION\|SYNTHETIC` | Verified | `corporate-action` |
| `CORPORATE_ACTION\|LIQUIDATION_DIVIDEND\|SYNTHETIC` | Verified | `corporate-action` |
| `CASH\|LIQUIDATION_PROCEEDS\|SYNTHETIC` | Verified | `corporate-action-cash` |
| anything else | — | `unknown`, with an `unknown-type` issue |

`CASH|INTEREST_PAYMENT` is one type for two things: account interest and a bond
coupon. Only `asset_class` and `symbol` tell them apart; a row with
`asset_class` `BOND` or with an ISIN is a `coupon`.

A `TRADING` row on any other asset class is read as `buy` or `sell` by its
type; the instrument class is in `assetClass` for the consumer to decide.

## Corporate actions

A corporate action comes as rows of two shapes, both kept as the file writes
them and linked by ISIN:

- **Securities** (`category` `CORPORATE_ACTION`): `symbol`, `name` and a signed
  `shares` — positive when securities come in, negative when they go out.
  `amount`, `fee`, `tax` and `currency` are empty. Kind `corporate-action`, with
  Trade Republic's subtype in `action`.
- **Money** (`category` `CASH`, `type` named after the action): `symbol`, `name`
  and a positive `amount`. Kind `corporate-action-cash`, with the type in
  `action`.

Seen so far:

- **Bond maturity**: `CORPORATE_ACTION|FINAL_MATURITY` takes out the whole
  nominal; `CASH|FINAL_MATURITY` pays it back (at par in the case seen). Same
  ISIN and `date`, different `datetime`.
- **Liquidation through intermediate securities**:
  `INTERMEDIATE_SECURITIES_DISTRIBUTION` brings in units of a `SYNTHETIC`
  instrument, `LIQUIDATION_DIVIDEND` takes them out, and
  `CASH|LIQUIDATION_PROCEEDS` pays the money. All three share the synthetic
  ISIN; the original holding is not named in them.

A subtype not listed stays `unknown` until it is seen and checked.

## Bonds

- `shares` is the nominal, `price` a fraction of it (`0.99` = 99 %).
- `amount` is not shares × price: it also includes the interest accrued since
  the last coupon, which has no column. The fee is apart, in `fee`. The library
  therefore never checks shares × price against amount on a bond.
- `accruedInterest` on `buy` and `sell` is derived: |amount| minus shares ×
  price rounded to cents, with the sign of `amount`. As amount is rounded to
  cents, it can be one cent off. `null` on any other asset class.
- `name` is the maturity, as text in the account's language (`Juni 2028`), not
  the issuer. The issuer is only in `description`, free text, and the library
  does not try to extract it.
- The coupon is `CASH|INTEREST_PAYMENT|BOND`, with the ISIN, and `shares` and
  `price` empty.

## Private markets

A private-markets purchase is two rows, weeks apart:

1. `CASH|PRIVATE_MARKET_BUY|PRIVATE_FUND` — the prepayment: negative `amount`,
   negative `fee`, and the ISIN. The money moves here.
2. `TRADING|BUY|PRIVATE_FUND` — the units allotted: `shares` and `price`, with
   `amount` and `fee` **empty**. No money moves here, so `private-market-trade`
   has `amount: null` and counting it cannot count the money twice.

The order id in the prepayment's `description` is not the trade's
`transaction_id`. To link them: same ISIN, the trade after the prepayment, and
shares × price equal to |amount| of the prepayment, **without** the fee. The
amount is rounded to cents, so compare with a tolerance of half a cent. The
library does not pair them itself.

## Repeated ids

`transaction_id` is unique within one export, but two exports whose periods
overlap can be joined and parsed together.

- Rows with the same id and identical cells are read once, with no issue.
- Rows with the same id and any cell different give no movement at all, and one
  `duplicate-id` issue on the first line, whose `lines` names every copy.

A row with an empty id is never treated as a repeat.

## Known limitation: savings plans are indistinguishable

A recurring savings-plan purchase is written as an ordinary `type=BUY`. The only
signal is the free text in `description`. There is no structured field for it,
so this library does not classify it.

## Why there is no dialect layer

`type` is a machine identifier in fixed English. It does not change with the
account's language setting (`name` on a bond does), so there is no
header-language detection and no localised-label normalisation to do.

## Format version

Verified against real exports downloaded between April and December 2026. The
format may still evolve; header drift is an `issue`, not an exception.
