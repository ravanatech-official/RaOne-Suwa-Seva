export const MAX_CSV_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_CSV_DATA_ROWS = 500;

/**
 * Neutralizes spreadsheet formula injection (=, +, -, @, tab, CR) and quotes cell.
 */
export function csvSafeCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function buildCsv(headers: string[], rows: unknown[][]): string {
  const headerLine = headers.map(csvSafeCell).join(",");
  const bodyLines = rows.map((row) => row.map(csvSafeCell).join(","));
  // UTF-8 BOM ensures Excel opens Unicode cleanly
  return "\uFEFF" + [headerLine, ...bodyLines].join("\r\n");
}

export function downloadCsv(filename: string, csvContent: string): void {
  const safeName = filename.replace(/[^a-zA-Z0-9_.-]/g, "_");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = safeName.endsWith(".csv") ? safeName : `${safeName}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * RFC-4180 compliant CSV parser handling BOM, quoted commas, escaped quotes (""),
 * CRLF/LF newlines, and strict row caps.
 */
export function parseCsvText(rawText: string): string[][] {
  if (rawText.length > MAX_CSV_BYTES) {
    throw new Error("CSV file exceeds 2 MB safety limit.");
  }

  const text = rawText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") {
        i += 1;
      }
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
        if (rows.length > MAX_CSV_DATA_ROWS + 1) {
          throw new Error(
            `CSV exceeds maximum ${MAX_CSV_DATA_ROWS} rows per import batch.`,
          );
        }
      }
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  if (inQuotes) {
    throw new Error("Malformed CSV: unclosed quote detected.");
  }

  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) {
    rows.push(row);
  }

  return rows;
}

export function normalizeCsvHeader(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function mapCsvRowsToObjects(text: string): {
  headers: string[];
  records: { rowNumber: number; data: Record<string, string> }[];
} {
  const matrix = parseCsvText(text);
  if (matrix.length === 0) {
    throw new Error("CSV file is empty.");
  }
  const rawHeaders = matrix[0];
  const normalizedHeaders = rawHeaders.map(normalizeCsvHeader);
  const records: { rowNumber: number; data: Record<string, string> }[] = [];

  for (let i = 1; i < matrix.length; i++) {
    const line = matrix[i];
    const obj: Record<string, string> = {};
    for (let c = 0; c < normalizedHeaders.length; c++) {
      const key = normalizedHeaders[c];
      if (key) {
        obj[key] = (line[c] ?? "").trim();
      }
    }
    records.push({ rowNumber: i + 1, data: obj });
  }

  return { headers: rawHeaders, records };
}
