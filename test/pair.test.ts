import { describe, expect, it } from "vitest";

import { classify } from "../src/classifiers/index.js";
import { pairSavebacks } from "../src/pair.js";
import { rawRowSchema } from "../src/schema.js";

function buy(over: Partial<Record<string, string>> = {}) {
  return classify(
    rawRowSchema.parse({
      datetime: "2026-06-02T08:04:00.000Z",
      category: "TRADING",
      type: "BUY",
      asset_class: "FUND",
      symbol: "IE00EXAMPLE01",
      shares: "0.0100000000",
      price: "100.0000000000",
      amount: "-1.00",
      currency: "EUR",
      transaction_id: "b1",
      ...over,
    }),
  );
}

function saveback(over: Partial<Record<string, string>> = {}) {
  return classify(
    rawRowSchema.parse({
      datetime: "2026-06-02T08:00:00.000Z",
      category: "CASH",
      type: "BENEFITS_SAVEBACK",
      asset_class: "FUND",
      symbol: "IE00EXAMPLE01",
      amount: "1.000000",
      currency: "EUR",
      transaction_id: "s1",
      ...over,
    }),
  );
}

describe("pairSavebacks", () => {
  it("pairs the gross bought minutes later, withholding on the purchase", () => {
    expect(pairSavebacks([saveback(), buy({ tax: "-0.19" })])).toEqual(
      new Map([["s1", "b1"]]),
    );
  });

  it("pairs the net bought days later, withholding on a saveback with no ISIN", () => {
    const pairs = pairSavebacks([
      saveback({ asset_class: "", symbol: "", tax: "-0.190000" }),
      buy({ datetime: "2026-06-05T09:00:00Z", amount: "-0.81" }),
    ]);
    expect(pairs).toEqual(new Map([["s1", "b1"]]));
  });

  it("reaches up to 7 days and no further, and never backwards", () => {
    const at = (datetime: string) =>
      pairSavebacks([saveback(), buy({ datetime })]).size;
    expect(at("2026-06-09T08:00:00.000Z")).toBe(1);
    expect(at("2026-06-09T08:00:00.001Z")).toBe(0);
    expect(at("2026-06-02T07:59:59.999Z")).toBe(0);
  });

  it("requires the saveback's ISIN when it has one", () => {
    expect(pairSavebacks([saveback(), buy({ symbol: "IE00EXAMPLE02" })]).size).toBe(0);
  });

  it("does not pair on an amount a cent off", () => {
    expect(
      pairSavebacks([saveback({ tax: "-0.19" }), buy({ amount: "-0.80" })]).size,
    ).toBe(0);
  });

  it("refuses a saveback with two candidates, and a buy claimed by two savebacks", () => {
    expect(
      pairSavebacks([
        saveback(),
        buy(),
        buy({ transaction_id: "b2", datetime: "2026-06-03T08:00:00Z" }),
      ]).size,
    ).toBe(0);
    expect(
      pairSavebacks([
        saveback({ datetime: "2026-06-01T08:00:00Z" }),
        saveback({ transaction_id: "s2" }),
        buy(),
      ]).size,
    ).toBe(0);
  });

  it("counts a movement passed twice once", () => {
    const repeated = buy();
    expect(pairSavebacks([saveback(), repeated, repeated])).toEqual(
      new Map([["s1", "b1"]]),
    );
  });
});
