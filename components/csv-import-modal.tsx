"use client";

import { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
} from "lucide-react";
import {
  buildCsv,
  downloadCsv,
  mapCsvRowsToObjects,
  MAX_CSV_BYTES,
} from "@/lib/csv";
import { Button, DialogModal } from "./ui";

export interface CsvValidationError {
  rowNumber: number;
  message: string;
}

export interface CsvParseResult<T> {
  valid: T[];
  errors: CsvValidationError[];
  previewHeaders: string[];
  getPreviewCells: (item: T) => string[];
}

interface CsvImportModalProps<T> {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  templateFilename: string;
  templateHeaders: string[];
  templateSampleRows: string[][];
  parseAndValidate: (
    records: { rowNumber: number; data: Record<string, string> }[],
  ) => CsvParseResult<T>;
  onImport: (validItems: T[]) => Promise<number>;
}

export function CsvImportModal<T>({
  open,
  onClose,
  title,
  description,
  templateFilename,
  templateHeaders,
  templateSampleRows,
  parseAndValidate,
  onImport,
}: CsvImportModalProps<T>) {
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<CsvParseResult<T> | null>(null);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importedCount, setImportedCount] = useState<number | null>(null);

  function resetState() {
    setFileName(null);
    setParsed(null);
    setFatalError(null);
    setImporting(false);
    setImportedCount(null);
  }

  function handleClose() {
    resetState();
    onClose();
  }

  function handleDownloadTemplate() {
    const csv = buildCsv(templateHeaders, templateSampleRows);
    downloadCsv(templateFilename, csv);
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setFatalError(null);
    setImportedCount(null);
    setParsed(null);

    if (file.size > MAX_CSV_BYTES) {
      setFatalError("CSV file is too large (maximum 2 MB per import).");
      return;
    }

    try {
      const text = await file.text();
      const { records } = mapCsvRowsToObjects(text);
      if (records.length === 0) {
        setFatalError("CSV contains headers only — add at least one data row.");
        return;
      }
      const res = parseAndValidate(records);
      setFileName(file.name);
      setParsed(res);
    } catch (err) {
      setFatalError(
        err instanceof Error ? err.message : "Could not read CSV file.",
      );
    }
  }

  async function handleConfirmImport() {
    if (!parsed || parsed.valid.length === 0) return;
    setFatalError(null);
    setImporting(true);
    try {
      const count = await onImport(parsed.valid);
      setImportedCount(count);
    } catch (err) {
      setFatalError(
        err instanceof Error ? err.message : "CSV import failed. No records were saved.",
      );
    } finally {
      setImporting(false);
    }
  }

  return (
    <DialogModal open={open} onClose={handleClose} title={title} maxWidth="max-w-2xl">
      <div className="space-y-4">
        <p className="text-xs leading-relaxed text-sky-200/80">{description}</p>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#14396b] bg-[#04142b] p-3.5">
          <div className="flex items-center gap-2.5 text-xs text-sky-100">
            <FileSpreadsheet className="h-4 w-4 shrink-0 text-brand-400" />
            <div>
              <p className="font-medium text-white">Need the exact column format?</p>
              <p className="text-[11px] text-sky-300/70">
                Headers: {templateHeaders.join(", ")}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="secondary"
            onClick={handleDownloadTemplate}
            className="px-3 py-1.5 text-xs"
          >
            <Download className="h-3.5 w-3.5" />
            Sample CSV Template
          </Button>
        </div>

        <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-brand-400/45 bg-[#04142b]/80 px-4 py-6 text-center transition hover:border-brand-400 hover:bg-[#081f42]">
          <Upload className="mb-2 h-6 w-6 text-brand-300" />
          <span className="text-sm font-medium text-sky-50">
            {fileName ? `Selected: ${fileName}` : "Click to choose a .csv file"}
          </span>
          <span className="mt-1 text-xs text-sky-300/70">
            UTF-8 CSV · Up to 500 rows (max 2 MB)
          </span>
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => void handleFileChange(e)}
            className="sr-only"
          />
        </label>

        {fatalError && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-2.5 text-xs text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{fatalError}</span>
          </div>
        )}

        {importedCount !== null && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-3.5 py-2.5 text-xs text-emerald-200">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                Successfully imported <strong>{importedCount}</strong> record(s) and
                logged field details to the Audit Trail.
              </span>
            </div>
            <Button type="button" onClick={handleClose} className="px-3 py-1 text-xs">
              Done
            </Button>
          </div>
        )}

        {parsed && importedCount === null && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="rounded-md border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-1 font-medium text-emerald-200">
                {parsed.valid.length} valid row(s) ready
              </span>
              {parsed.errors.length > 0 && (
                <span className="rounded-md border border-amber-400/30 bg-amber-500/15 px-2.5 py-1 font-medium text-amber-200">
                  {parsed.errors.length} skipped / invalid row(s)
                </span>
              )}
            </div>

            {parsed.errors.length > 0 && (
              <div className="max-h-32 overflow-y-auto rounded-lg border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-100">
                <p className="mb-1.5 font-semibold text-amber-200">
                  Rows with issues (will be skipped):
                </p>
                <ul className="space-y-1">
                  {parsed.errors.slice(0, 25).map((err, idx) => (
                    <li key={`${err.rowNumber}-${idx}`} className="font-mono text-[11px]">
                      Row {err.rowNumber}: {err.message}
                    </li>
                  ))}
                  {parsed.errors.length > 25 && (
                    <li className="text-[11px] text-amber-300/80">
                      +{parsed.errors.length - 25} more validation error(s)
                    </li>
                  )}
                </ul>
              </div>
            )}

            {parsed.valid.length > 0 && (
              <div className="max-h-56 overflow-auto rounded-lg border border-[#14396b] bg-[#04142b]">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-[#081d3d] text-[11px] font-semibold uppercase tracking-wide text-sky-300/80">
                    <tr>
                      {parsed.previewHeaders.map((h) => (
                        <th key={h} className="border-b border-[#14396b] px-3 py-2">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#11305c]">
                    {parsed.valid.slice(0, 15).map((item, idx) => (
                      <tr key={idx}>
                        {parsed.getPreviewCells(item).map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className="max-w-[180px] truncate px-3 py-1.5 text-sky-100"
                          >
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {parsed.valid.length > 15 && (
                  <p className="border-t border-[#11305c] px-3 py-1.5 text-[11px] text-sky-300/70">
                    Showing first 15 of {parsed.valid.length} valid rows...
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={handleClose}>
            Cancel
          </Button>
          {importedCount === null && (
            <Button
              type="button"
              disabled={!parsed || parsed.valid.length === 0 || importing}
              onClick={() => void handleConfirmImport()}
            >
              {importing
                ? "Importing..."
                : `Import ${parsed?.valid.length ?? 0} Valid Record(s)`}
            </Button>
          )}
        </div>
      </div>
    </DialogModal>
  );
}
