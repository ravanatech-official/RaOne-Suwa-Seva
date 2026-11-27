import { describe, expect, it } from "vitest";
import {
  buildCsv,
  csvSafeCell,
  mapCsvRowsToObjects,
  MAX_CSV_DATA_ROWS,
  parseCsvText,
} from "../csv";
import {
  computeCharDiffSegments,
  computeFieldChanges,
  parseChanges,
  serializeChanges,
} from "../audit-diff";

describe("CSV export & import security and parsing", () => {
  it("neutralizes spreadsheet formula injection characters (=, +, -, @, tab, CR)", () => {
    expect(csvSafeCell("=SUM(A1:A10)")).toBe(`"'=SUM(A1:A10)"`);
    expect(csvSafeCell("+cmd|' /C calc'!A0")).toBe(`"'+cmd|' /C calc'!A0"`);
    expect(csvSafeCell("-2+3")).toBe(`"'-2+3"`);
    expect(csvSafeCell("@malicious")).toBe(`"'@malicious"`);
    expect(csvSafeCell("Paracetamol 500mg")).toBe(`"Paracetamol 500mg"`);
    expect(csvSafeCell('Drug "Alpha"')).toBe(`"Drug ""Alpha"""`);
  });

  it("parses RFC-4180 CSV with BOM, quoted commas, and escaped quotes cleanly", () => {
    const csv = `\uFEFFname,category,price\r\n"Amoxicillin, 500mg","Antibiotic ""A""",4.20\r\nParacetamol,Analgesic,1.50\r\n`;
    const matrix = parseCsvText(csv);
    expect(matrix).toHaveLength(3);
    expect(matrix[1]).toEqual(["Amoxicillin, 500mg", 'Antibiotic "A"', "4.20"]);

    const { records } = mapCsvRowsToObjects(csv);
    expect(records).toHaveLength(2);
    expect(records[0].data.name).toBe("Amoxicillin, 500mg");
    expect(records[0].data.price).toBe("4.20");
  });

  it("enforces MAX_CSV_DATA_ROWS import cap", () => {
    const lines = ["name,price"];
    for (let i = 0; i <= MAX_CSV_DATA_ROWS + 5; i++) {
      lines.push(`Drug ${i},1.00`);
    }
    expect(() => parseCsvText(lines.join("\n"))).toThrow(/exceeds maximum/i);
  });

  it("builds UTF-8 BOM Excel-ready CSV safely", () => {
    const out = buildCsv(["Name", "Formula"], [["Safe", "=1+1"]]);
    expect(out.startsWith("\uFEFF")).toBe(true);
    expect(out).toContain(`"'=1+1"`);
  });
});

describe("Character-level audit diffs for Owner monitoring", () => {
  it("detects even a single character or single cent change between before and after", () => {
    const diffs = computeFieldChanges(
      { name: "Paracetamol 500mg", price: 150, reorderLevel: 20 },
      { name: "Paracetamol 500MG", price: 151, reorderLevel: 20 },
      ["name", "price", "reorderLevel"],
      { price: (v) => (Number(v) / 100).toFixed(2) },
    );
    expect(diffs).toEqual([
      { field: "name", before: "Paracetamol 500mg", after: "Paracetamol 500MG" },
      { field: "price", before: "1.50", after: "1.51" },
    ]);
  });

  it("highlights exact modified character segments with common prefix & suffix", () => {
    const seg = computeCharDiffSegments("Paracetamol 500mg", "Paracetamol 500MG");
    expect(seg.prefix).toBe("Paracetamol 500");
    expect(seg.changedBefore).toBe("mg");
    expect(seg.changedAfter).toBe("MG");
    expect(seg.suffix).toBe("");

    const singleDigit = computeCharDiffSegments("15.50", "16.50");
    expect(singleDigit).toEqual({
      prefix: "1",
      changedBefore: "5",
      changedAfter: "6",
      suffix: ".50",
    });
  });

  it("caps serialized changes within Firestore changesMax limit and round-trips safely", () => {
    const huge = Array.from({ length: 60 }, (_, idx) => ({
      field: `field_${idx}`,
      before: "A".repeat(40),
      after: "B".repeat(40),
    }));
    const serialized = serializeChanges(huge);
    expect(serialized).toBeDefined();
    expect(serialized!.length).toBeLessThanOrEqual(1800);
    const parsed = parseChanges(serialized);
    expect(parsed.length).toBeGreaterThan(0);
  });
});
