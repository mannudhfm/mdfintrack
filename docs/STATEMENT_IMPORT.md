# PDF, CSV, and XLSX statement import

In a signed-in workspace, open **Statement Import → Upload PDF, CSV or XLSX**. Select an active bank, savings, or credit card account and the statement period. Use fictional files when testing locally. **Use a synthetic fixture** runs the simulated workflow. In demo mode, the browser checks the extension and size.

1. Select **Extract statement**. Choose the worksheet for XLSX, or supply the statement password if prompted for PDF. Compare the preview with the source. Confirm the header row, date, description, and amount fields. Map either a signed amount or separate debit and credit columns. Map value date, reference, balance, currency, and DR/CR when present.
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

### Bank compatibility

These institution names can be recognized as PDF header hints. Generic CSV, XLSX, and PDF processing and manual mapping are available for compatible tables.

| Bank                | Formats considered | Layout version | Representative fixture | Extraction and verification               |
| ------------------- | ------------------ | -------------- | ---------------------- | ----------------------------------------- |
| SBI                 | CSV, XLSX, PDF     | Unknown        | Pending                | Generic path only. Bank layout unverified |
| HDFC Bank           | CSV, XLSX, PDF     | Unknown        | Pending                | Generic path only. Bank layout unverified |
| ICICI Bank          | CSV, XLSX, PDF     | Unknown        | Pending                | Generic path only. Bank layout unverified |
| Axis Bank           | CSV, XLSX, PDF     | Unknown        | Pending                | Generic path only. Bank layout unverified |
| Kotak Mahindra Bank | CSV, XLSX, PDF     | Unknown        | Pending                | Generic path only. Bank layout unverified |
| IDFC FIRST Bank     | CSV, XLSX, PDF     | Unknown        | Pending                | Generic path only. Bank layout unverified |

Synthetic fixtures exercise extraction, encryption, OCR, column mapping, source identity, and reconciliation. Real statement variants, nested layouts, and regional scripts require representative fixtures. [Categorization](CATEGORIZATION.md)

### File constraints

- CSV accepts UTF-8, including BOM, and commas, semicolons, or tabs. Quoted fields and metadata lines are supported. XLSX accepts worksheets in an unencrypted OOXML workbook. Numeric and serial date cells are parsed from stored values, including both Excel date systems.
- Files are bounded to 4 MiB, 2,000 populated rows, 40 columns, and 4,096 characters per cell. XLSX adds eight sheets, 128 archive entries, 80,000 worksheet cells, and 16 MiB of expanded archive data. The browser checks the extension. The server validates the declared format against the contents.
- INR is the supported currency. Map a currency column when available. The file can contain signed or DR/CR amounts and Indian or Western thousands grouping. Amounts are converted to integer paise. Conflicting signs, fractional paise, mixed currencies, and formulas in mapped fields are rejected. XLSX parsing rejects encrypted workbooks, macros, external relationships, and embedded objects. Legacy XLS and XLSM are unsupported.
- The spreadsheet worker has a seven-second deadline. The server accepts two concurrent spreadsheet uploads and holds up to eight shared drafts per API process, with one active draft per workspace and session. The draft lasts up to 15 minutes from extraction. Use the same API process until confirmation. A restart clears drafts. Confirmed batches and their idempotency receipts remain in PostgreSQL.

## PDF mapping and review

- `generic-pdf-table/v1` groups positioned text by line and columns. It can combine wrapped descriptions and read repeated headings, references, and balance lines. Review the proposed mapping and use the optional first and last transaction row numbers to limit the region. A bank name detected in the header is an institution hint. Individual bank layouts, cross-page wrapped rows, complex merged columns, and other scripts need representative fixtures or another export format.
- The extraction screen distinguishes text, OCR, and table reconstruction. For scanned pages, compare the date, amount, direction, and balance for every selected row with the original. The parser rejects low-confidence mapped financial fields and preserves each row's page, line, and method. Leave an uncertain row out of the batch and enter it manually from the source if needed. An omitted page, excluded row, or reconciliation warning requires acknowledgment before confirmation.
- The default PDF limit is 20 pages and 4 MiB. OCR uses at most 2.5 million rendered pixels on a page and 50 million across the document. The parser limits embedded image size to 16 million pixels and extracted text to 400,000 characters. Extraction terminates after cancellation, a 90-second attempt deadline, or a 25-second OCR deadline on any page. PDF extraction admits one running attempt by default and holds at most two raw PDFs per API process. It permits five accepted uploads per workspace per minute. A protected PDF permits three user-supplied attempts. It expires after two minutes waiting for a password.

The optional backend environment setting `MDFINTRACK_PDF_LIMITS` accepts a JSON object, such as `{"pages":10,"ocrPages":5,"attemptMs":60000}`. Allowed keys are `uploadBytes`, `pages`, `ocrPages`, `pagePixels`, `totalPixels`, `embeddedImagePixels`, `textCharacters`, `rows`, `attemptMs`, `ocrPageMs`, `startsPerMinute`, and `concurrentJobs`. Overrides can lower the defaults. `concurrentJobs` may be raised from one to two after memory and load verification. Raw storage remains in memory, with a fixed two-file cap.

## Fictional PDF walkthrough

Generate fresh statements into the ignored `statements/` directory with `npm.cmd run fixtures:pdf --prefix backend`. The command uses exclusive creation to protect existing files. Use a fictional signed-in workspace with an active bank account opened by November 1, 2026, and select November 2026 in the wizard.

1. Open `fictional-text.pdf`. The generic mapping should expose three transaction rows, page locations, and an opening and closing balance. Validate the defaults and verify three debits of ₹12.34 before confirming and undoing the batch.
2. Open `fictional-encrypted.pdf`. Try an incorrect value, then enter `fictional-statement-password`. Check that the show/hide control works and that the password field clears after submission. Cancel and start again to verify the job is discarded.
3. Open `fictional-scan.pdf` and `fictional-mixed.pdf`. The scan should show OCR on both pages and the mixed file on page 2. Compare amounts and directions before acknowledging OCR. Review in both themes and at phone width.
4. Upload a fictional non-PDF with a `.pdf` extension and check for an error. Repeat the same confirmed import and check the duplicate status. Try CSV and XLSX after discarding an unfinished PDF.

## Retention and parser extensions

The API receives a binary body after session, origin, and CSRF checks. It keeps the upload bytes in memory for extraction and hashing. The parser writes no temporary files. HTTP logs exclude the filename and statement content. Preview information remains in memory until expiration, discard, replacement, or cleanup after confirmation. The browser uses in-memory preview state and the service worker bypasses the API.

Confirmed import batches retain the destination account, institution, selected period, and source format, digest, and sheet identity. Confirmed postings keep source row IDs, original descriptions and dates, direction, optional bank references, and duplicate fingerprints. Safe undo retains receipt history. Sample cells, rejected rows, value dates, running balances, and reconciliation messages are draft information. [Database schema](DATABASE_SCHEMA.md)

PDF job IDs and drafts are bound to both the authenticated workspace and session. A retry retains the encrypted bytes in memory until the password arrives or the attempt expires. The password travels in a same-origin CSRF-protected POST body directly from the input and stays out of Redux. The server passes it to the isolated process for the current attempt and never stores it in a database or log. The document, raster images and OCR results stay in memory. The worker uses local assets with disk caching disabled. Only the existing confirmation path persists transactions, source locations and import receipts.

The parser registry uses `csv-parse` for delimited text and `yauzl` with `saxes` for bounded ZIP and XML processing. The pinned releases match the project’s Node 22 runtime and use MIT, MIT, and ISC licenses respectively. [CSV Parse](https://csv.js.org/parse/) · [yauzl](https://github.com/thejoshwolfe/yauzl) · [saxes](https://github.com/lddubeau/saxes)

Generic mapping is available for files that follow these constraints. Future SBI, HDFC Bank, ICICI Bank, Axis Bank, Kotak Mahindra Bank, and IDFC FIRST Bank profiles need representative sanitized fixtures with the original layout, sheet and header variations, reconciliation anchors, bank references, and expected normalized rows. Include ambiguous dates, overlap, and malformed input examples. Bank-specific compatibility remains unverified.

To contribute a layout, start with a bank-provided sample or reproduce the column structure in a fictional fixture generator. Use fictional names, addresses, identifiers, account numbers, references, and balances. For an authorized sanitized source, also check metadata, attachments, annotations, invisible text, and image layers for personal information. Black rectangles alone can leave readable text underneath. Keep source documents outside Git and contribute the generated layout and expected normalized rows.

PDF.js 6.5.438 opens and renders PDFs in a Node child process. The renderer ignores annotations and the application never executes the PDF viewer scripting or attachment APIs. Canvas 1.0.13 supplies the native raster surface. Tesseract.js 7.0.0 uses the pinned English asset from `@tesseract.js-data/eng` 1.0.0. Provision assets with `npm ci`. Each OCR process verifies the SHA-256 of `4.0.0_best_int/eng.traineddata.gz` against `45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91`. PDF.js, Tesseract.js, and tessdata use Apache-2.0. Canvas uses MIT. [PDF.js release](https://github.com/mozilla/pdf.js/releases/tag/v6.5.438) · [PDF.js advisory](https://github.com/mozilla/pdf.js/security/advisories/GHSA-hq66-cqwq-w95j) · [Canvas](https://github.com/Brooooooklyn/canvas) · [Tesseract.js local installation](https://github.com/naptha/tesseract.js/blob/master/docs/local-installation.md) · [English model](https://github.com/tesseract-ocr/tessdata_best)
