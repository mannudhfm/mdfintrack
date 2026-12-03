# CSV and XLSX statement import

In a signed-in workspace, open **Statement Import → Upload CSV or XLSX**. Select an active bank, savings, or credit card account and the statement period. Use fictional files when testing locally. **Use a synthetic fixture** runs the simulated workflow. In demo mode, only the extension and size are checked on the device.

1. Select **Extract statement**. Choose the worksheet for an XLSX file and compare the preview with the source. Confirm the header row, date, description, and amount fields. Map either a signed amount or separate debit and credit columns. Map value date, reference, balance, currency, and DR/CR when present.
2. Choose day first or month first for ambiguous numeric dates. ISO dates, named months, unambiguous dates, and Excel date serials work with the default setting. Use a four-digit year for text dates.
3. Select **Validate mapped rows**. Inspect rejected rows and reconciliation warnings. Opening and closing balance lines inform reconciliation and leave the account’s opening position unchanged.
4. Continue to classification and review. Use **Edit** to choose a category, transfer counterpart, or original expense for a refund. Confirm a possible duplicate separately only after checking the source. Keep confirmed duplicates excluded. Saving a merchant rule advances the workspace revision. Use **Review statement again** and validate the mapping to refresh and retain eligible edits.
5. Review the selected rows and acknowledge any extraction or reconciliation issues. Confirm, then inspect the batch in **Import history**. **Undo import** reverses eligible batches and preserves their receipts. A subsequent edit or linked posting can block undo.

This fictional CSV includes a debit and a refund. A refund requires an eligible original workspace expense. The dates must be on or after the destination account’s opening date.

```csv
Fictional statement
Opening balance,,,,,100.00
Date,Description,Debit,Credit,Reference,Running balance
2026-11-13,"Fictional cafe, west",12.34,,fictional-1,87.66
2026-11-14,Fictional refund,,2.34,fictional-2,90.00
Closing balance,,,,,90.00
```

## Supported formats and limits

- CSV accepts UTF-8, including BOM, and commas, semicolons, or tabs. Quoted fields and metadata lines are supported. XLSX accepts worksheets in an unencrypted OOXML workbook. Numeric and serial date cells are parsed from stored values, including both Excel date systems.
- Files are bounded to 4 MiB, 2,000 populated rows, 40 columns, and 4,096 characters per cell. XLSX adds eight sheets, 128 archive entries, 80,000 worksheet cells, and 16 MiB of expanded archive data. The browser checks the extension. The server validates the declared format against the contents.
- INR is the supported currency. Map a currency column when available. The file can contain signed or DR/CR amounts and Indian or Western thousands grouping. Amounts are converted to integer paise. Conflicting signs, fractional paise, mixed currencies, and formulas in mapped fields are rejected. XLSX parsing rejects encrypted workbooks, macros, external relationships, and embedded objects. Legacy XLS, XLSM, PDF and OCR extraction are outside this phase.
- Files are processed in a worker with a seven-second deadline and bounded memory. The server accepts two concurrent uploads and holds up to eight drafts per API process, with one active draft per workspace and session. A draft lasts up to 15 minutes. Use the same API process until confirmation. A restart clears drafts. Confirmed batches and their idempotency receipts remain in PostgreSQL.

## Retention and parser extensions

The API receives a binary body after session, origin, and CSRF checks. It keeps the upload bytes in memory for extraction and hashing. The parser writes no temporary files. HTTP logs exclude the filename and statement content. Preview information remains in memory until expiration, discard, replacement, or cleanup after confirmation. The browser uses in-memory preview state and the service worker bypasses the API.

Confirmed import batches retain the destination account, institution, selected period, and source format, digest, and sheet identity. Confirmed postings keep source row IDs, original descriptions and dates, direction, optional bank references, and duplicate fingerprints. Safe undo retains receipt history. Sample cells, rejected rows, value dates, running balances, and reconciliation messages are draft information. [Database schema](DATABASE_SCHEMA.md)

The parser registry uses `csv-parse` for delimited text and `yauzl` with `saxes` for bounded ZIP and XML processing. The pinned releases match the project’s Node 22 runtime and use MIT, MIT, and ISC licenses respectively. [CSV Parse](https://csv.js.org/parse/) · [yauzl](https://github.com/thejoshwolfe/yauzl) · [saxes](https://github.com/lddubeau/saxes)

Generic mapping is available for files that follow these constraints. Future SBI, HDFC Bank, ICICI Bank, Axis Bank, Kotak Mahindra Bank, and IDFC FIRST Bank profiles need representative sanitized fixtures with the original layout, sheet and header variations, reconciliation anchors, bank references, and expected normalized rows. Include ambiguous dates, overlap, and malformed input examples. Bank-specific compatibility remains unverified.
