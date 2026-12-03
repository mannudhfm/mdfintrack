# Workspace performance benchmarks

## Phase 6A

The dashboard, accounts, transactions, monthly expenses, and settings use the reference-only projection. The dashboard and monthly expenses read ledger windows and bring in original expenses for refund attribution. Monthly reporting builds daily groups in one pass. Expanding a day retrieves a page of postings. Account balances aggregate debits and credits in PostgreSQL. The reports builder, import, events and some planning views still use the full signed-in projection for their existing workflows. Financial writes still validate the committed dataset through the shared domain rules.

The local sweep used Node 22.19.0 and PostgreSQL 17.12 on the guarded Docker test service with eight CPUs and 3.71 GiB memory. Each logical fixture transaction is one expense and one stored posting. A transfer is one logical record with two account effects, and a grouped loan payment can create multiple posting records. The fixture uses 365 dates, one account, and no refunds, so its measurements represent this workload. Other usage patterns and concurrent traffic can differ.

Times are p50 / p95 in milliseconds, using three warmed reads per size and the nearest-rank p95. A single number indicates one observation for a write or restore step. Compare with the Phase 5H medians below. The release baseline is 10,000 postings, 50,000 is an extended target, and 100,000 is a benchmark. The app imposes no transaction-count cap.

| Operation | 1,000 | 10,000 | 50,000 | 100,000 |
| --- | ---: | ---: | ---: | ---: |
| Dashboard | 89 / 92 | 267 / 351 | 961 / 971 | 2,195 / 2,866 |
| Transaction page, 25 rows | 32 / 35 | 93 / 224 | 244 / 283 | 450 / 725 |
| Account history, 25 rows | 48 / 54 | 219 / 241 | 193 / 201 | 390 / 480 |
| Account balances | 27 / 27 | 64 / 91 | 105 / 108 | 219 / 234 |
| Monthly expenses | 62 / 65 | 292 / 369 | 982 / 1,296 | 1,803 / 1,959 |
| Income and expenses report | 112 / 115 | 554 / 557 | 1,745 / 2,076 | 4,411 / 4,584 |
| Full projection | 105 / 114 | 583 / 673 | 1,984 / 2,200 | 5,117 / 8,708 |
| Reference-only projection | 59 / 60 | 56 / 56 | 70 / 73 | 114 / 122 |
| Reminders | 81 / 86 | 67 / 73 | 90 / 95 | 181 / 197 |
| Post one expense | 162 | 777 | 4,708 | 8,407 |
| Backup export | 108 / 120 | 498 / 635 | 2,191 / 3,176 | 6,527 / 6,751 |
| Migration preview / commit | 197 / 406 | 392 / 2,572 | Above cap | Above cap |
| Restore preview / commit | 158 / 675 | 851 / 4,505 | Above cap | Above cap |

| Uncompressed response bytes | 1,000 | 10,000 | 50,000 | 100,000 |
| --- | ---: | ---: | ---: | ---: |
| Dashboard | 4,118 | 4,158 | 4,185 | 4,192 |
| Transaction page and account history | 9,356 | 9,401 | 9,429 | 9,430 |
| Account balances | 348 | 350 | 351 | 352 |
| Monthly expenses | 5,090 | 5,245 | 5,402 | 5,402 |
| Reference-only projection | 2,562 | 2,562 | 2,562 | 2,562 |
| Full projection | 369,254 | 3,679,455 | 18,431,455 | 36,871,456 |
| Post expense receipt | 466 | 466 | 466 | 466 |
| Backup export envelope | 369,379 | 3,679,580 | 18,431,580 | 36,871,581 |
| Restore preview / commit receipts | 1,087 / 396 | 1,089 / 397 | Above cap | Above cap |

| PostgreSQL physical bytes | 1,000 | 10,000 | 50,000 | 100,000 |
| --- | ---: | ---: | ---: | ---: |
| Isolated test database | 109,590,195 | 111,982,259 | 125,408,947 | 136,828,595 |
| Ledger relation including indexes | 98,246,656 | 100,638,720 | 114,040,832 | 125,460,480 |

Physical sizes describe the entire reused database and relation, including pages allocated by previous isolated test runs.

PostgreSQL used `ledger_date_idx` for the date page with `LIMIT 25`, which took 0.26–0.96 ms in the four benchmark plans. For the six-month date range, it used index scans at 1,000, 10,000 and 50,000 postings. At 100,000 postings the planner used a sequential scan to return 50,142 rows in 17.8 ms. This fixture selects half the only active large workspace. Adding an index for that broad predicate would need evidence from a representative multi-workspace workload. The 12-second statement deadline remains in effect.

A focused rerun explained the exact monthly ledger query, including its refund-original join. The 1,000-posting plan selected 548 rows in 1.7 ms using `ledger_date_idx`. The 10,000-posting plan selected 5,086 rows in 76.7 ms using `ledger_account_idx`. Both expense-only fixture plans skipped original-expense lookups. The PostgreSQL execution timings exclude planning, decoding, aggregation, and HTTP work.

The 100,000-posting monthly p50 fell from 11,205 ms to 1,803 ms. Dashboard p50 fell from 7,463 ms to 2,195 ms. Page and account-history timings varied and the full projection remains larger than 36 MB at that scale. The largest verified application round trip was 3,679,558 bytes with 10,000 postings. A second run compared the exported records, IDs, receipt sources, and month against both migrated and restored records. Restore commit took 4.5 seconds in the sweep and 12.6 seconds in the focused run, spanning multiple database statements. The 50,000- and 100,000-posting exports exceed the 10 MiB restore cap. Recovery above the cap uses PostgreSQL archives. A staged or chunked workspace restore needs separate approval. [Recovery](RECOVERY.md)

## Phase 5H baseline

Node.js 22.19.0 on Windows 11, Intel Core i5-1035G1 with four cores and eight logical processors, and PostgreSQL 17.12 in Docker Desktop. Docker reported eight CPUs and 3.71 GiB memory. Requests used local HTTP and a guarded restricted test role. Times include database work and response processing. Development records were outside the benchmark.

Each synthetic workspace had one account and deterministic expenses spread over 365 dates. Read values are the median of three observations after one warmup. Writes, migration, and restore are single observations. The fixture excludes concurrent client load, WAN time, and large collections of recurring, event, and loan references. Other work on the host can affect timing.

```powershell
docker compose --profile test up -d --wait postgres-test
npm.cmd run benchmark:workspace --prefix backend
npm.cmd run benchmark:workspace --prefix backend -- 1000 10000
```

### Recorded results

Milliseconds from the completed run after batched writes, dashboard payload reduction, and direct settings reads. Metrics below precede the last refund-join change, which has a separate database measurement.

| Operation                         | 1,000 postings | 10,000 postings |          50,000 postings |         100,000 postings |
| --------------------------------- | -------------: | --------------: | -----------------------: | -----------------------: |
| Dashboard                         |            187 |             475 |                    2,894 |                    7,463 |
| Transaction first page, 25 rows   |            234 |              48 |                      176 |                      381 |
| Merchant search with month filter |             28 |              45 |                      132 |                      201 |
| Account history, 25 rows          |            246 |              67 |                      159 |                      336 |
| Monthly expenses                  |            103 |             441 |                    4,612 |                   11,205 |
| Income and expenses report        |            113 |             431 |                    4,839 |                    8,177 |
| Full workspace projection         |            119 |             552 |                    5,051 |                    6,342 |
| Reference-only projection         |             94 |              80 |                       96 |                      103 |
| Settings read                     |             37 |              40 |                       41 |                       33 |
| Backup export                     |            120 |           1,021 |                    3,292 |                    6,815 |
| Post one expense                  |            178 |           1,181 |                    6,088 |                   10,713 |
| Migration preview                 |            116 |             992 | Above browser file limit | Above browser file limit |
| Migration commit                  |            432 |           4,009 | Above browser file limit | Above browser file limit |
| Restore preview                   |            134 |           2,137 | Above browser file limit | Above browser file limit |
| Restore commit                    |            585 |           6,318 | Above browser file limit | Above browser file limit |

| Payload, uncompressed bytes | 1,000 postings | 10,000 postings | 50,000 postings | 100,000 postings |
| --------------------------- | -------------: | --------------: | --------------: | ---------------: |
| Dashboard                   |          3,882 |           3,918 |           3,941 |            3,948 |
| Full workspace projection   |        369,254 |       3,679,455 |      18,431,455 |       36,871,456 |
| Reference-only projection   |          2,562 |           2,562 |           2,562 |            2,562 |
| Workspace backup            |        369,379 |       3,679,580 |      18,431,580 |       36,871,581 |

### Observations and follow-up

- The initial 10,000-posting dashboard response was 312,391 bytes. Removing transaction arrays from its budget preview reduced the same response to 3,918 bytes.
- Batched replacement reduced the observed 1,000-posting migration from 4,458 to 432 ms and restore from 7,374 to 585 ms. The initial 10,000-posting migration returned HTTP 500. The batched run committed it in 4,009 ms.
- PostgreSQL used `ledger_date_idx` for the indexed date-range query with a 25-record limit in the 1,000-posting plan. A 50,000-posting transaction summary stalled during a warmup and was canceled before the recorded successful samples. The revised query looks up originals only for refunds. An `EXPLAIN ANALYZE` of its aggregate at 100,000 postings took 2,831 ms and performed zero original-row index scans for the expense-only workspace. A 12-second PostgreSQL statement deadline now bounds individual financial statements.
- The dashboard and other screens still request the full workspace projection when they require ledger details. The reference-only route fits transaction browsing and limits its startup data. Report and mutation paths still decode the full workspace to apply shared financial rules.
- Backups above the 10 MiB browser file cap cannot round-trip through the in-app restore flow. Use the PostgreSQL recovery procedure for larger archives. Large-ledger payload size, latency, and round-trip recovery limits should gate release scope. [Database recovery](RECOVERY.md) · [Production readiness](PRODUCTION_READINESS.md)
