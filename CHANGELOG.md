# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres
to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.0] - 2026-12-14

Breaking changes are marked **Breaking** and each one is explained in
[Migrating from 0.2](#migrating-from-02).

### Added

- Bonds: a bond buy or sell is read as nominal (shares) and a price per unit of nominal, and gets accruedInterest, derived from the amount and rounded to cents. accruedInterest is null on every other asset class.
- New kinds (**Breaking** for an exhaustive switch):
  - coupon: a bond coupon, with its ISIN and withholding;
  - top-up: CASH|CUSTOMER_INPAYMENT, a card top-up, with amount and fee as the file writes them;
  - corporate-action: the securities leg of a corporate action, a signed change of shares by ISIN, with Trade Republic's subtype in action (FINAL_MATURITY, INTERMEDIATE_SECURITIES_DISTRIBUTION, LIQUIDATION_DIVIDEND);
  - corporate-action-cash: the money leg (CASH|FINAL_MATURITY, CASH|LIQUIDATION_PROCEEDS);
  - private-market-payment: the prepayment of a private-markets order;
  - private-market-trade: the units allotted later, with amount null.
- CASH|TRANSFER_INBOUND is read as a transfer, inbound, with instant false.
- saveback has isin, null when the row has none.
- pairSavebacks(movements): a pure function that pairs each saveback with the buy it paid for, as a Map from saveback id to buy id. Optional: parseTransactionsCsv does not call it.
- duplicate-id issue (**Breaking** for an exhaustive switch on issue codes).
- invalid-row has a reason: invalid-date, invalid-number, missing-currency, invalid-cells or unexpected. The list can grow in a minor version, so never switch on it exhaustively.
- CellError, the TypeError that Money.parse, decimal and parseDatetime throw, with the reason of the cell that failed.
- SCHEMA.md: a status per category|type|asset_class combination (verified, reported, unverified), the asset_class values seen, and the rules for dates, repeated ids, bonds and private markets.
- CI on Node 22 and 24, with every test run in UTC and in Europe/Madrid.
- Dependabot for npm and GitHub Actions, minor and patch updates grouped.
- A publish workflow on v* tags, with npm trusted publishing and provenance.

### Changed

- **Breaking**: a datetime without an offset (Z or ±hh:mm) is an invalid-row, and parseDatetime throws on it.
- **Breaking**: a transfer's direction comes from the sign of the amount, not from the type.
- **Breaking**: CASH|INTEREST_PAYMENT with asset_class BOND, or with an ISIN, is a coupon, not interest.
- **Breaking**: a missing currency is no longer taken as EUR. A row with money and no currency is an invalid-row; a row with no money, such as a corporate action, needs none.
- **Breaking**: a row with the wrong number of fields (a malformed-csv issue) gives no movement and is not in records.
- **Breaking**: only empty lines are skipped (nothing, or only separators and empty quotes). A row with transaction_id, type and amount empty but other cells filled is read like any other.
- **Breaking**: a transaction_id repeated with different content gives no movement and a duplicate-id issue. Identical repeats are read once.
- **Breaking**: buy and sell have a new required field, accruedInterest.
- **Breaking**: rows that were unknown in 0.2 now have their own kind: see Added.
- **Breaking**: Node 22 or later. Node 20 reached end of life in April 2026.

### Fixed

- The same CSV gave different instants on machines in different time zones when a datetime had no offset.
- A TRANSFER_INSTANT_INBOUND with a negative amount (a debit) was reported as inbound.
- A bond coupon was reported as account interest.
- TRADING|BUY|PRIVATE_FUND, which comes with an empty amount, was an invalid-row and gave no movement.
- A row without a currency was given EUR without saying so.
- A row with transaction_id, type and amount empty was skipped without an issue, even when other cells were filled.
- A row with a field missing or one too many was read with its cells shifted into the wrong columns, and gave a movement with the wrong data next to its malformed-csv issue.

### Migrating from 0.2

**Exhaustive switch on kind.** Six new kinds: coupon, top-up, corporate-action, corporate-action-cash, private-market-payment, private-market-trade. TypeScript points at every switch that misses them. Rows of these types used to be unknown (with an unknown-type issue), except the coupon, which was interest.

**Exhaustive switch on issue codes.** One new code, duplicate-id, with an extra field, lines: number[].

**Datetime without an offset.**
- Before: parsed in the local time zone of the machine.
- Now: the row is an invalid-row; parseDatetime throws a TypeError.
- To do: nothing for a Trade Republic export, which always has the offset. If you build rows yourself, add Z or ±hh:mm.

**Transfer direction.**
- Before: from the type, so a TRANSFER_INSTANT_INBOUND with a negative amount was inbound.
- Now: from the sign; that row is outbound.
- To do: if you corrected the direction yourself with amount.isNegative, that code can go.

**Bond coupon.**
- Before: kind interest.
- Now: kind coupon, with isin, name and assetClass.
- To do: if you add up interest, add coupon where you mean coupons.

**Missing currency.**
- Before: EUR was assumed.
- Now: a row with an amount, fee or tax and no currency is an invalid-row.
- To do: nothing for a Trade Republic export, whose only rows without a currency carry no money. If you build rows yourself, fill currency.

**Rows with the wrong number of fields.**
- Before: a malformed-csv issue, but the row was still read, with its cells shifted, and gave a movement.
- Now: the malformed-csv issue only; no movement, and the row is not in records.
- To do: nothing for a well-formed export. If you used those movements, repair the line in the file.

**Rows with transaction_id, type and amount empty.**
- Before: skipped without an issue, whatever the other cells held.
- Now: read like any other row, so it gives a movement (usually unknown, with an unknown-type issue) or an invalid-row. Only empty lines are still skipped.
- To do: nothing for a Trade Republic export, which has no such rows. If you relied on the skip, filter those movements yourself.

**Repeated transaction_id.**
- Before: every row gave a movement, repeated or not.
- Now: identical copies give one movement; differing copies give none, and a duplicate-id issue.
- To do: if you joined overlapping exports and removed duplicates yourself, that code can go. Handle duplicate-id like invalid-row.

**accruedInterest on buy and sell.**
- Before: absent.
- Now: required, Money or null.
- To do: a custom classifier that builds buy or sell must add accruedInterest: null (or its own value for a bond).

**Rows that were unknown.**
- Before: CUSTOMER_INPAYMENT, TRANSFER_INBOUND, PRIVATE_MARKET_BUY, FINAL_MATURITY, LIQUIDATION_PROCEEDS and the corporate actions were unknown, and TRADING|BUY|PRIVATE_FUND was an invalid-row.
- Now: each has its kind, and no issue.
- To do: a custom classifier that handled them can be removed. If kept, it still wins, since it decides before falling through to classify.

**Node.**
- Before: Node 20 or later.
- Now: Node 22 or later.

## [0.2.0] - 2026-09-09

### Added

- Classifiers for three more verified types: sell, dividend, direct-debit.
- Verified against a real export.
- sell mirrors buy's shape, with the file's own signs (shares negative, amount positive).
- dividend includes an FX leg only when the instrument isn't EUR-native, same rule as card. Amount has no fixed sign.
- direct-debit is its own kind, not a transfer — the file calls it inbound but the amount is always negative.
- Fixture rows for each new type, including a negative dividend and an unclassified corporate action row.
- SCHEMA.md updated: three types moved to verified, CORPORATE_ACTION noted as an observed category.

## [0.1.0] - 2026-09-04

### Added

- Parser for Trade Republic's official transaction CSV export.
- Zod schema for the 23 columns, all validated as strings.
- Money, a decimal.js wrapper built from raw cell text — keeps the file's inconsistent decimal count (6 on cash rows, 2 on trading rows) intact.
- Classifiers for seven verified types: buy, card, card international, transfer in, transfer out, interest, saveback.
- Unknown fallback — any other row keeps its full data and shows up in issues instead of being dropped.
- Node entry point for reading a file from disk; the main entry point stays isomorphic.
- Custom classifier support, to teach the parser a new type without forking.
- CI running pnpm verify on push and PR.
- SCHEMA.md, with every claim marked verified, reported, or expected.


[Unreleased]: https://github.com/aritzmmartinez/libtraderepublic/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/aritzmmartinez/libtraderepublic/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/aritzmmartinez/libtraderepublic/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/aritzmmartinez/libtraderepublic/releases/tag/v0.1.0