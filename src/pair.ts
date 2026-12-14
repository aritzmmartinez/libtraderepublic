import type { Movement, BuyMovement, SavebackMovement } from "./types.js";

const WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

function isCandidate(saveback: SavebackMovement, buy: BuyMovement): boolean {
  const gap = buy.datetime.getTime() - saveback.datetime.getTime();
  if (gap < 0 || gap > WINDOW_MS) return false;
  if (saveback.isin !== null && buy.isin !== saveback.isin) return false;
  const invested = saveback.amount.value
    .abs()
    .minus(saveback.tax?.value.abs() ?? 0);
  return buy.amount.value.abs().equals(invested);
}

/**
 * Pairs each saveback with the purchase it paid for: a buy 0 to 7 days later,
 * of the saveback's ISIN when it names one, for the saveback's amount minus
 * its withholding. Only pairs unique on both sides are returned, as a map from
 * saveback id to buy id. A pure helper: parseTransactionsCsv does not call it.
 */
export function pairSavebacks(
  movements: readonly Movement[],
): Map<string, string> {
  const unique = new Map<string, Movement>();
  for (const movement of movements) {
    if (!unique.has(movement.id)) unique.set(movement.id, movement);
  }
  const all = [...unique.values()];
  const savebacks = all.filter((m) => m.kind === "saveback");
  const buys = all.filter((m) => m.kind === "buy");

  const candidates = new Map<string, string[]>();
  const claims = new Map<string, number>();
  for (const saveback of savebacks) {
    const found = buys
      .filter((buy) => isCandidate(saveback, buy))
      .map((buy) => buy.id);
    candidates.set(saveback.id, found);
    for (const id of found) claims.set(id, (claims.get(id) ?? 0) + 1);
  }

  const pairs = new Map<string, string>();
  for (const [saveback, found] of candidates) {
    const [only] = found;
    if (found.length === 1 && only !== undefined && claims.get(only) === 1) {
      pairs.set(saveback, only);
    }
  }
  return pairs;
}
