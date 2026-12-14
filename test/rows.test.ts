import { describe, expect, it } from "vitest";

import { classify, parseDatetime } from "../src/classifiers/index.js";
import { parseTransactionsCsv } from "../src/parser.js";
import { CSV_COLUMNS, rawRowSchema } from "../src/schema.js";
import type { Movement, MovementKind } from "../src/types.js";

type Row = Partial<Record<string, string>>;

function csvOf(...rows: Row[]): string {
  const lines = rows.map((row) =>
    CSV_COLUMNS.map((column) => `"${row[column] ?? ""}"`).join(","),
  );
  return [CSV_COLUMNS.join(","), ...lines].join("\n") + "\n";
}

function one<K extends MovementKind>(
  kind: K,
  row: Row,
): Extract<Movement, { kind: K }> {
  const movement = classify(rawRowSchema.parse(row));
  expect(movement.kind).toBe(kind);
  return movement as Extract<Movement, { kind: K }>;
}

const interest: Row = {
  datetime: "2026-05-01T00:03:00.000123Z",
  category: "CASH",
  type: "INTEREST_PAYMENT",
  amount: "2.410000",
  tax: "-0.470000",
  currency: "EUR",
  transaction_id: "int-1",
};

describe("datetime", () => {
  it("runs under the zone its vitest project sets", () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(
      process.env.TZ,
    );
  });

  it("reads a Z or ±hh:mm offset as one instant, at any fraction length", () => {
    for (const value of [
      "2026-05-01T10:00:00Z",
      "2026-05-01T10:00:00.000Z",
      "2026-05-01T10:00:00.000999Z",
      "2026-05-01T12:00:00.000+02:00",
    ]) {
      expect(parseDatetime(value).toISOString()).toBe(
        "2026-05-01T10:00:00.000Z",
      );
    }
    expect(parseDatetime("2026-05-01T10:00:00.123456Z").toISOString()).toBe(
      "2026-05-01T10:00:00.123Z",
    );
  });

  it("refuses a datetime with no offset, which each machine would read in its own zone", () => {
    for (const value of [
      "2026-05-01T10:00:00",
      "2026-05-01T10:00:00.123456",
      "2026-05-01 10:00:00",
      "2026-05-01",
    ]) {
      expect(() => parseDatetime(value)).toThrow(/offset/);
      const parsed = parseTransactionsCsv(csvOf({ ...interest, datetime: value }));
      expect(parsed.movements).toEqual([]);
      expect(parsed.issues).toMatchObject([{ code: "invalid-row", line: 2 }]);
      expect(parsed.issues[0]?.message).toMatch(/offset/);
    }
  });

  it("keeps date as the file writes it, even when it is not datetime's UTC day", () => {
    const action = one("corporate-action", {
      datetime: "2026-05-04T06:00:00.000500Z",
      date: "2026-05-01",
      category: "CORPORATE_ACTION",
      type: "FINAL_MATURITY",
      asset_class: "BOND",
      symbol: "XS0000EXBND1",
      shares: "-100.0000000000",
    });
    expect(action.raw.date).toBe("2026-05-01");
    expect(action.datetime.toISOString().slice(0, 10)).toBe("2026-05-04");
  });
});

describe("currency", () => {
  it("never defaults a missing currency: a row with money and no currency is invalid", () => {
    const parsed = parseTransactionsCsv(csvOf({ ...interest, currency: "" }));
    expect(parsed.movements).toEqual([]);
    expect(parsed.issues.map((i) => i.code)).toEqual(["invalid-row"]);
    expect(parsed.issues[0]?.message).toMatch(/no currency/);
  });
});

describe("bonds", () => {
  const bond: Row = {
    datetime: "2026-05-02T09:30:00.123Z",
    category: "TRADING",
    type: "BUY",
    asset_class: "BOND",
    name: "Juni 2028",
    symbol: "XS0000EXBND1",
    shares: "100.0000000000",
    price: "0.9900000000",
    amount: "-100.25",
    fee: "-1.00",
    currency: "EUR",
    description: "Buy order, Example Issuer AG",
    transaction_id: "bond-1",
  };

  it("reads a bond buy as nominal and a price per unit of nominal, with accrued interest derived", () => {
    const buy = one("buy", bond);
    expect(buy.shares.toFixed()).toBe("100");
    expect(buy.price.raw).toBe("0.9900000000");
    expect(buy.amount.raw).toBe("-100.25");
    expect(buy.fee?.raw).toBe("-1.00");
    expect(buy.accruedInterest?.raw).toBe("-1.25");
    expect(buy.name).toBe("Juni 2028");
  });

  it("rounds the clean value to cents before deriving accrued interest", () => {
    const buy = one("buy", {
      ...bond,
      shares: "3.0000000000",
      price: "0.9955555555",
      amount: "-3.03",
    });
    // 3 × 0.9955555555 = 2.9866666665 → 2.99
    expect(buy.accruedInterest?.raw).toBe("-0.04");
  });

  it("reads a bond sale with the same rule, with the sign of the proceeds", () => {
    const sell = one("sell", {
      ...bond,
      type: "SELL",
      shares: "-100.0000000000",
      amount: "100.40",
    });
    expect(sell.accruedInterest?.raw).toBe("1.40");
  });

  it("leaves accrued interest null on every other asset class", () => {
    expect(one("buy", { ...bond, asset_class: "FUND", amount: "-99.00" }).accruedInterest).toBeNull();
  });

  it("reads a coupon apart from account interest", () => {
    const coupon = one("coupon", {
      ...interest,
      asset_class: "BOND",
      name: "Juni 2028",
      symbol: "XS0000EXBND1",
      tax: "",
    });
    expect(coupon.isin).toBe("XS0000EXBND1");
    expect(coupon.assetClass).toBe("BOND");
    expect(coupon.tax).toBeNull();
    expect(one("interest", interest).tax?.raw).toBe("-0.470000");
  });

  it("reads a coupon by its ISIN even if asset_class is missing", () => {
    expect(one("coupon", { ...interest, symbol: "XS0000EXBND1" }).isin).toBe(
      "XS0000EXBND1",
    );
  });
});

describe("corporate actions", () => {
  it("reads the securities leg as a signed change of shares, without money or currency", () => {
    const action = one("corporate-action", {
      datetime: "2026-05-04T05:00:00.000800Z",
      category: "CORPORATE_ACTION",
      type: "INTERMEDIATE_SECURITIES_DISTRIBUTION",
      asset_class: "SYNTHETIC",
      symbol: "DE000EXRGT01",
      shares: "3.0000000000",
      transaction_id: "ca-1",
    });
    expect(action.action).toBe("INTERMEDIATE_SECURITIES_DISTRIBUTION");
    expect(action.shares.toFixed()).toBe("3");
    expect(action.amount).toBeNull();
    expect(action.fee).toBeNull();
  });

  it("reads the cash leg with the same action name", () => {
    const cash = one("corporate-action-cash", {
      datetime: "2026-05-04T05:00:01Z",
      category: "CASH",
      type: "LIQUIDATION_PROCEEDS",
      asset_class: "SYNTHETIC",
      symbol: "DE000EXRGT01",
      amount: "6.000000",
      currency: "EUR",
    });
    expect(cash.action).toBe("LIQUIDATION_PROCEEDS");
    expect(cash.isin).toBe("DE000EXRGT01");
    expect(cash.amount.raw).toBe("6.000000");
  });

  it("still reports a corporate action subtype it does not know", () => {
    const parsed = parseTransactionsCsv(
      csvOf({
        datetime: "2026-05-04T05:00:00Z",
        category: "CORPORATE_ACTION",
        type: "STOCK_SPLIT",
        symbol: "DE000EXRGT01",
        shares: "1.0000000000",
        transaction_id: "ca-2",
      }),
    );
    expect(parsed.movements.map((m) => m.kind)).toEqual(["unknown"]);
    expect(parsed.issues.map((i) => i.code)).toEqual(["unknown-type"]);
  });
});

describe("private markets", () => {
  it("reads the prepayment with its fee and ISIN", () => {
    const payment = one("private-market-payment", {
      datetime: "2026-05-05T12:00:00.000700Z",
      category: "CASH",
      type: "PRIVATE_MARKET_BUY",
      asset_class: "PRIVATE_FUND",
      symbol: "LU0000EXPMF1",
      amount: "-250.000000",
      fee: "-2.500000",
      currency: "EUR",
    });
    expect(payment.isin).toBe("LU0000EXPMF1");
    expect(payment.amount.raw).toBe("-250.000000");
    expect(payment.fee?.raw).toBe("-2.500000");
  });

  it("reads the later trade with no amount and no fee, so the money is not counted twice", () => {
    const trade = one("private-market-trade", {
      datetime: "2026-07-05T15:00:00.456Z",
      category: "TRADING",
      type: "BUY",
      asset_class: "PRIVATE_FUND",
      symbol: "LU0000EXPMF1",
      shares: "2.5000000000",
      price: "100.0000000000",
      currency: "EUR",
    });
    expect(trade.side).toBe("buy");
    expect(trade.shares.times(trade.price.value).toFixed()).toBe("250");
    expect(trade.amount).toBeNull();
    expect(trade.fee).toBeNull();
  });
});

describe("cash rows", () => {
  it("reads a card top-up with amount and fee as the file writes them", () => {
    const topUp = one("top-up", {
      datetime: "2026-05-06T10:00:00.000300Z",
      category: "CASH",
      type: "CUSTOMER_INPAYMENT",
      amount: "101.000000",
      fee: "-1.000000",
      currency: "EUR",
    });
    expect(topUp.amount.raw).toBe("101.000000");
    expect(topUp.fee?.raw).toBe("-1.000000");
  });

  it("accepts a positive card row with no merchant or MCC, a refund", () => {
    const refund = one("card", {
      datetime: "2026-05-07T13:13:13.131313Z",
      category: "CASH",
      type: "CARD_TRANSACTION",
      amount: "12.750000",
      currency: "EUR",
    });
    expect(refund.amount.isNegative).toBe(false);
    expect(refund.merchant).toBe("");
    expect(refund.mccCode).toBeNull();
  });

  it("gives a saveback its ISIN, or null when it has none", () => {
    const saveback: Row = {
      datetime: "2026-05-08T05:30:00Z",
      category: "CASH",
      type: "BENEFITS_SAVEBACK",
      amount: "1.000000",
      currency: "EUR",
    };
    expect(one("saveback", saveback).isin).toBeNull();
    expect(
      one("saveback", { ...saveback, asset_class: "FUND", symbol: "IE00EXAMPLE01" }).isin,
    ).toBe("IE00EXAMPLE01");
  });
});

describe("repeated transaction_id", () => {
  const other = { ...interest, transaction_id: "int-2" };

  it("reads identical rows once, with no issue", () => {
    const parsed = parseTransactionsCsv(csvOf(interest, other, interest));
    expect(parsed.movements.map((m) => m.id)).toEqual(["int-1", "int-2"]);
    expect(parsed.records).toHaveLength(2);
    expect(parsed.issues).toEqual([]);
  });

  it("reads none of the rows when their content differs, and names every line", () => {
    const parsed = parseTransactionsCsv(
      csvOf(interest, other, { ...interest, amount: "9.990000" }),
    );
    expect(parsed.movements.map((m) => m.id)).toEqual(["int-2"]);
    expect(parsed.issues).toMatchObject([
      { code: "duplicate-id", line: 2, lines: [2, 4] },
    ]);
    expect(parsed.issues[0]?.message).toMatch(/int-1/);
  });

  it("leaves rows with no id alone", () => {
    const parsed = parseTransactionsCsv(
      csvOf({ ...interest, transaction_id: "" }, { ...interest, transaction_id: "" }),
    );
    expect(parsed.movements).toHaveLength(2);
  });
});

describe("malformed rows", () => {
  const header = CSV_COLUMNS.join(",");
  const cells = (row: Row) => CSV_COLUMNS.map((c) => `"${row[c] ?? ""}"`);
  const other = { ...interest, transaction_id: "int-2" };

  it("gives no movement for a row with a cell missing, whose cells would be shifted", () => {
    const short = cells(interest);
    short.splice(16, 1); // fx_rate gone: transaction_id slides out of its column
    const parsed = parseTransactionsCsv(
      [header, short.join(","), cells(other).join(",")].join("\n"),
    );
    expect(parsed.movements.map((m) => m.id)).toEqual(["int-2"]);
    expect(parsed.records.map((r) => r.transaction_id)).toEqual(["int-2"]);
    expect(parsed.issues).toMatchObject([{ code: "malformed-csv", line: 2 }]);
  });

  it("does the same for a row with a cell too many", () => {
    const long = [...cells(interest), '"extra"'];
    const parsed = parseTransactionsCsv(
      [header, cells(other).join(","), long.join(",")].join("\n"),
    );
    expect(parsed.movements.map((m) => m.id)).toEqual(["int-2"]);
    expect(parsed.issues).toMatchObject([{ code: "malformed-csv", line: 3 }]);
  });

  it("puts the row's cells in raw", () => {
    const long = [...cells(interest), '"extra"'];
    const parsed = parseTransactionsCsv([header, long.join(",")].join("\n"));
    expect(parsed.issues).toMatchObject([
      { code: "malformed-csv", raw: { transaction_id: interest.transaction_id } },
    ]);
  });

  it("reports a short row even when the shift leaves id, type and amount empty", () => {
    const short = cells(interest);
    short.splice(1, 1); // date gone: id, type and amount all land on empty cells
    const parsed = parseTransactionsCsv(
      [header, short.join(","), cells(other).join(",")].join("\n"),
    );
    expect(parsed.movements.map((m) => m.id)).toEqual(["int-2"]);
    expect(parsed.records.map((r) => r.transaction_id)).toEqual(["int-2"]);
    expect(parsed.issues).toMatchObject([{ code: "malformed-csv", line: 2 }]);
  });

  it("skips only truly empty lines: nothing, or only separators and empty quotes", () => {
    const blank = CSV_COLUMNS.map(() => "").join(",");
    const quoted = CSV_COLUMNS.map(() => '""').join(",");
    const parsed = parseTransactionsCsv(
      [header, "", blank, quoted, cells(other).join(","), ""].join("\n"),
    );
    expect(parsed.issues).toEqual([]);
    expect(parsed.movements.map((m) => m.id)).toEqual(["int-2"]);
  });

  it("never drops a well-formed row silently, even with id, type and amount empty", () => {
    const parsed = parseTransactionsCsv(
      csvOf({ datetime: "2026-05-01T10:00:00Z", category: "CASH", name: "Something" }),
    );
    expect(parsed.records).toHaveLength(1);
    expect(parsed.issues.map((i) => i.code)).toEqual(["unknown-type"]);
  });

  it("reads CRLF line endings like LF", () => {
    const parsed = parseTransactionsCsv(
      [header, cells(interest).join(","), cells(other).join(",")].join("\r\n") +
        "\r\n",
    );
    expect(parsed.issues).toEqual([]);
    expect(parsed.movements.map((m) => m.id)).toEqual(["int-1", "int-2"]);
    expect(parsed.records[1]?.mcc_code).toBe("");
  });
});

describe("invalid-row reason", () => {
  const reasonOf = (row: Row, options = {}) => {
    const [issue] = parseTransactionsCsv(csvOf(row), options).issues;
    return issue?.code === "invalid-row" ? issue.reason : issue?.code;
  };

  it("names the rule the row broke", () => {
    expect(reasonOf({ ...interest, datetime: "2026-05-01T10:00:00" })).toBe(
      "invalid-date",
    );
    expect(reasonOf({ ...interest, amount: "1,50" })).toBe("invalid-number");
    expect(reasonOf({ ...interest, currency: "" })).toBe("missing-currency");
    expect(
      reasonOf(interest, {
        classify: () => {
          throw new Error("custom classifier failed");
        },
      }),
    ).toBe("unexpected");
  });
});
