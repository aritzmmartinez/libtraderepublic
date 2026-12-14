import Papa from "papaparse";

import { classify } from "./classifiers/index.js";
import { CellError } from "./money.js";
import { missingColumns, rawRowSchema, unknownColumns } from "./schema.js";
import type { RawRow } from "./schema.js";
import type { Issue, Movement } from "./types.js";

export interface ParseOptions {
  classify?: (row: RawRow) => Movement;
}

export interface ParseResult {
  records: RawRow[];
  movements: Movement[];
  issues: Issue[];
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function parseTransactionsCsv(
  csv: string,
  options: ParseOptions = {},
): ParseResult {
  const classifyRow = options.classify ?? classify;
  const parsed = Papa.parse<Record<string, string>>(csv, {
    header: true,
    skipEmptyLines: "greedy",
  });

  const issues: Issue[] = [];
  const records: RawRow[] = [];
  const movements: Movement[] = [];

  const header = parsed.meta.fields ?? [];
  for (const name of unknownColumns(header)) {
    issues.push({
      code: "unknown-column",
      line: 1,
      message: `Column not known to this version: "${name}"`,
      raw: header,
    });
  }
  for (const name of missingColumns(header)) {
    issues.push({
      code: "missing-column",
      line: 1,
      message: `Column missing from the export: "${name}"`,
      raw: header,
    });
  }

  const malformed = new Set<number>();
  for (const error of parsed.errors) {
    if (error.row !== undefined) malformed.add(error.row);
    issues.push({
      code: "malformed-csv",
      line: (error.row ?? 0) + 2,
      message: error.message,
      raw: error.row === undefined ? null : (parsed.data[error.row] ?? null),
    });
  }

  const read: { line: number; row: RawRow; raw: Record<string, string> }[] = [];
  parsed.data.forEach((raw, index) => {
    const line = index + 2;
    if (malformed.has(index)) return;

    const validated = rawRowSchema.safeParse(raw);
    if (!validated.success) {
      issues.push({
        code: "invalid-row",
        line,
        reason: "invalid-cells",
        message: validated.error.issues.map((i) => i.message).join("; "),
        raw,
      });
      return;
    }

    read.push({ line, row: validated.data, raw });
  });

  const byId = new Map<string, typeof read>();
  for (const entry of read) {
    if (entry.row.transaction_id === "") continue;
    const same = byId.get(entry.row.transaction_id) ?? [];
    same.push(entry);
    byId.set(entry.row.transaction_id, same);
  }

  for (const entry of read) {
    const { line, row, raw } = entry;
    const repeats = byId.get(row.transaction_id) ?? [entry];
    const [first] = repeats;
    const identical = repeats.every(
      (other) => JSON.stringify(other.row) === JSON.stringify(first?.row),
    );
    if (identical && entry !== first) continue;
    records.push(row);
    if (!identical) {
      if (entry === first) {
        issues.push({
          code: "duplicate-id",
          line,
          lines: repeats.map((other) => other.line),
          message: `transaction_id "${row.transaction_id}" repeated with different content on lines ${repeats.map((other) => other.line).join(", ")}`,
          raw: repeats.map((other) => other.raw),
        });
      }
      continue;
    }

    let movement: Movement;
    try {
      movement = classifyRow(row);
    } catch (error) {
      issues.push({
        code: "invalid-row",
        line,
        reason: error instanceof CellError ? error.reason : "unexpected",
        message: message(error),
        raw,
      });
      continue;
    }

    movements.push(movement);
    if (movement.kind === "unknown") {
      issues.push({
        code: "unknown-type",
        line,
        message: `Unclassified type: "${row.category}|${row.type}"`,
        raw,
      });
    }
  }

  return { records, movements, issues };
}
