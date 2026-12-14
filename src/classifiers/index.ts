import { z } from "zod";

import { CellError, Money, decimal, maybeDecimal } from "../money.js";
import type { Decimal } from "../money.js";
import type { RawRow } from "../schema.js";
import type { Movement } from "../types.js";

export const CLASSIFIED_TYPES = [
  "TRADING|BUY",
  "TRADING|SELL",
  "CASH|CARD_TRANSACTION",
  "CASH|CARD_TRANSACTION_INTERNATIONAL",
  "CASH|TRANSFER_INBOUND",
  "CASH|TRANSFER_INSTANT_INBOUND",
  "CASH|TRANSFER_INSTANT_OUTBOUND",
  "CASH|TRANSFER_DIRECT_DEBIT_INBOUND",
  "CASH|CUSTOMER_INPAYMENT",
  "CASH|INTEREST_PAYMENT",
  "CASH|DIVIDEND",
  "CASH|BENEFITS_SAVEBACK",
  "CASH|PRIVATE_MARKET_BUY",
  "CASH|FINAL_MATURITY",
  "CASH|LIQUIDATION_PROCEEDS",
  "CORPORATE_ACTION|FINAL_MATURITY",
  "CORPORATE_ACTION|INTERMEDIATE_SECURITIES_DISTRIBUTION",
  "CORPORATE_ACTION|LIQUIDATION_DIVIDEND",
] as const;

const isoWithOffset = z.iso.datetime({ offset: true });

export function parseDatetime(value: string): Date {
  if (!isoWithOffset.safeParse(value).success) {
    throw new CellError(
      "invalid-date",
      `Not an ISO 8601 datetime with a Z or ±hh:mm offset: ${JSON.stringify(value)}`,
    );
  }
  return new Date(value.replace(/(\.\d{3})\d+/, "$1"));
}

function nullIfEmpty(value: string): string | null {
  return value === "" ? null : value;
}

function maybeMoney(raw: string, currency: string): Money | null {
  if (raw === "") return null;
  if (currency === "") {
    throw new CellError(
      "missing-currency",
      `Amount ${JSON.stringify(raw)} has no currency`,
    );
  }
  return Money.parse(raw, currency);
}

function money(raw: string, currency: string): Money {
  return maybeMoney(raw, currency) ?? Money.parse(raw, currency);
}

function base(row: RawRow) {
  return {
    id: row.transaction_id,
    datetime: parseDatetime(row.datetime),
    fee: maybeMoney(row.fee, row.currency),
    tax: maybeMoney(row.tax, row.currency),
    description: row.description,
    raw: row,
  };
}

function instrument(row: RawRow) {
  return { isin: row.symbol, name: row.name, assetClass: row.asset_class };
}

function fx(row: RawRow) {
  return {
    originalAmount: maybeMoney(
      row.original_amount,
      row.original_currency || row.currency,
    ),
    fxRate: maybeDecimal(row.fx_rate),
  };
}

/**
 * A bond's amount is nominal × price plus the interest accrued since the last
 * coupon, with no column of its own. Derived, so it carries the rounding of
 * amount to cents: up to one cent off.
 */
function accruedInterest(
  row: RawRow,
  amount: Money,
  shares: Decimal,
  price: Money,
): Money | null {
  if (row.asset_class !== "BOND") return null;
  const clean = shares.abs().times(price.value).toDecimalPlaces(2);
  const accrued = amount.value.abs().minus(clean);
  const signed =
    amount.isNegative && !accrued.isZero() ? accrued.neg() : accrued;
  return Money.parse(signed.toFixed(2), row.currency);
}

function trade(row: RawRow) {
  const amount = money(row.amount, row.currency);
  const shares = decimal(row.shares);
  const price = money(row.price, row.currency);
  return {
    ...base(row),
    ...instrument(row),
    amount,
    shares,
    price,
    accruedInterest: accruedInterest(row, amount, shares, price),
  };
}

export function classify(row: RawRow): Movement {
  const currency = row.currency;
  const key = `${row.category}|${row.type}`;

  if (
    row.asset_class === "PRIVATE_FUND" &&
    (key === "TRADING|BUY" || key === "TRADING|SELL")
  ) {
    return {
      ...base(row),
      ...instrument(row),
      kind: "private-market-trade",
      side: row.type === "BUY" ? "buy" : "sell",
      shares: decimal(row.shares),
      price: money(row.price, currency),
      amount: maybeMoney(row.amount, currency),
    };
  }

  switch (key) {
    case "TRADING|BUY":
      return { ...trade(row), kind: "buy" };

    case "TRADING|SELL":
      return { ...trade(row), kind: "sell" };

    case "CASH|DIVIDEND":
      return {
        ...base(row),
        ...instrument(row),
        ...fx(row),
        kind: "dividend",
        amount: money(row.amount, currency),
        shares: decimal(row.shares),
      };

    case "CASH|TRANSFER_DIRECT_DEBIT_INBOUND":
      return {
        ...base(row),
        kind: "direct-debit",
        amount: money(row.amount, currency),
      };

    case "CASH|CARD_TRANSACTION":
    case "CASH|CARD_TRANSACTION_INTERNATIONAL":
      return {
        ...base(row),
        ...fx(row),
        kind: "card",
        amount: money(row.amount, currency),
        merchant: row.name,
        international: row.type === "CARD_TRANSACTION_INTERNATIONAL",
        mccCode: nullIfEmpty(row.mcc_code),
      };

    case "CASH|TRANSFER_INBOUND":
    case "CASH|TRANSFER_INSTANT_INBOUND":
    case "CASH|TRANSFER_INSTANT_OUTBOUND": {
      const amount = money(row.amount, currency);
      return {
        ...base(row),
        kind: "transfer",
        amount,
        // The sign decides: TR writes some debits as TRANSFER_INSTANT_INBOUND.
        direction: amount.isNegative ? "outbound" : "inbound",
        instant: row.type !== "TRANSFER_INBOUND",
        counterpartyName: nullIfEmpty(row.counterparty_name),
        counterpartyIban: nullIfEmpty(row.counterparty_iban),
        paymentReference: nullIfEmpty(row.payment_reference),
      };
    }

    case "CASH|CUSTOMER_INPAYMENT":
      return {
        ...base(row),
        kind: "top-up",
        amount: money(row.amount, currency),
      };

    case "CASH|INTEREST_PAYMENT":
      if (row.asset_class === "BOND" || row.symbol !== "") {
        return {
          ...base(row),
          ...instrument(row),
          kind: "coupon",
          amount: money(row.amount, currency),
        };
      }
      return {
        ...base(row),
        kind: "interest",
        amount: money(row.amount, currency),
      };

    case "CASH|BENEFITS_SAVEBACK":
      return {
        ...base(row),
        kind: "saveback",
        amount: money(row.amount, currency),
        isin: nullIfEmpty(row.symbol),
      };

    case "CASH|PRIVATE_MARKET_BUY":
      return {
        ...base(row),
        ...instrument(row),
        kind: "private-market-payment",
        amount: money(row.amount, currency),
      };

    case "CASH|FINAL_MATURITY":
    case "CASH|LIQUIDATION_PROCEEDS":
      return {
        ...base(row),
        ...instrument(row),
        kind: "corporate-action-cash",
        action: row.type,
        amount: money(row.amount, currency),
      };

    case "CORPORATE_ACTION|FINAL_MATURITY":
    case "CORPORATE_ACTION|INTERMEDIATE_SECURITIES_DISTRIBUTION":
    case "CORPORATE_ACTION|LIQUIDATION_DIVIDEND":
      return {
        ...base(row),
        ...instrument(row),
        kind: "corporate-action",
        action: row.type,
        shares: decimal(row.shares),
        amount: maybeMoney(row.amount, currency),
      };

    default:
      return {
        ...base(row),
        kind: "unknown",
        amount: maybeMoney(row.amount, currency),
        category: row.category,
        type: row.type,
      };
  }
}
