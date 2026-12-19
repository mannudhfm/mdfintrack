# Workspace performance benchmarks

## Phase 6A

The dashboard, accounts, transactions, monthly expenses, and settings use the reference-only projection. The dashboard and monthly expenses read ledger windows and bring in original expenses for refund attribution. Monthly reporting builds daily groups in one pass. Expanding a day retrieves a page of postings. Account balances aggregate debits and credits in PostgreSQL. The reports builder, import, events and some planning views still use the full signed-in projection for their existing workflows. Financial writes still validate the committed dataset through the shared domain rules.

The local sweep used Node 22.19.0 and PostgreSQL 17.12 on the guarded Docker test service with eight CPUs and 3.71 GiB memory. Each logical fixture transaction is one expense and one stored posting. A transfer is one logical record with two account effects, and a grouped loan payment can create multiple posting records. The fixture uses 365 dates, one account, and no refunds, so its measurements represent this workload. Other usage patterns and concurrent traffic can differ.

Times are p50 / p95 in milliseconds, using three warmed reads per size and the nearest-rank p95. A single number indicates one observation for a write or restore step. Compare with the Phase 5H medians below. The release baseline is 10,000 postings, 50,000 is an extended target, and 100,000 is a benchmark. The app imposes no transaction-count cap.

| Operation                  |     1,000 |      10,000 |        50,000 |       100,000 |
| -------------------------- | --------: | ----------: | ------------: | ------------: |
| Dashboard                  |   89 / 92 |   267 / 351 |     961 / 971 | 2,195 / 2,866 |
| Transaction page, 25 rows  |   32 / 35 |    93 / 224 |     244 / 283 |     450 / 725 |
| Account history, 25 rows   |   48 / 54 |   219 / 241 |     193 / 201 |     390 / 480 |
| Account balances           |   27 / 27 |     64 / 91 |     105 / 108 |     219 / 234 |
| Monthly expenses           |   62 / 65 |   292 / 369 |   982 / 1,296 | 1,803 / 1,959 |
| Income and expenses report | 112 / 115 |   554 / 557 | 1,745 / 2,076 | 4,411 / 4,584 |
| Full projection            | 105 / 114 |   583 / 673 | 1,984 / 2,200 | 5,117 / 8,708 |
| Reference-only projection  |   59 / 60 |     56 / 56 |       70 / 73 |     114 / 122 |
| Reminders                  |   81 / 86 |     67 / 73 |       90 / 95 |     181 / 197 |
| Post one expense           |       162 |         777 |         4,708 |         8,407 |
| Backup export              | 108 / 120 |   498 / 635 | 2,191 / 3,176 | 6,527 / 6,751 |
| Migration preview / commit | 197 / 406 | 392 / 2,572 |     Above cap |     Above cap |
| Restore preview / commit   | 158 / 675 | 851 / 4,505 |     Above cap |     Above cap |

| Uncompressed response bytes          |       1,000 |      10,000 |     50,000 |    100,000 |
| ------------------------------------ | ----------: | ----------: | ---------: | ---------: |
| Dashboard                            |       4,118 |       4,158 |      4,185 |      4,192 |
| Transaction page and account history |       9,356 |       9,401 |      9,429 |      9,430 |
| Account balances                     |         348 |         350 |        351 |        352 |
| Monthly expenses                     |       5,090 |       5,245 |      5,402 |      5,402 |
| Reference-only projection            |       2,562 |       2,562 |      2,562 |      2,562 |
| Full projection                      |     369,254 |   3,679,455 | 18,431,455 | 36,871,456 |
| Post expense receipt                 |         466 |         466 |        466 |        466 |
| Backup export envelope               |     369,379 |   3,679,580 | 18,431,580 | 36,871,581 |
| Restore preview / commit receipts    | 1,087 / 396 | 1,089 / 397 |  Above cap |  Above cap |

| PostgreSQL physical bytes         |       1,000 |      10,000 |      50,000 |     100,000 |
| --------------------------------- | ----------: | ----------: | ----------: | ----------: |
| Isolated test database            | 109,590,195 | 111,982,259 | 125,408,947 | 136,828,595 |
| Ledger relation including indexes |  98,246,656 | 100,638,720 | 114,040,832 | 125,460,480 |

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

## PDF extraction

### Statement reliability fixtures

On Windows with the compiled child worker, the four-page 61-transaction text fixture finished in 2.14 seconds elapsed, used 1.80 seconds of worker CPU, and peaked at 93 MiB of worker RSS. It returned 61 rows, exercised the changed column geometry, and reconciled without OCR. A two-page mixed fixture took 8.74 seconds elapsed, used 6.63 seconds of worker CPU, and peaked at 209 MiB of worker RSS. OCR ran on page 2, and both transactions reconciled. These are single-run child-process measurements. Render capacity still requires measurements of the API and worker together on the target host.

The compiled Node 22.19 worker was exercised on Windows 11 on an Intel Core i5-1035G1 with eight logical processors and about 7.8 GiB of visible RAM. Each fictional statement contained one transaction per page, repeated headers, and opening and closing balances. The worker processed each job in a new child process. Measurements include startup. Worker RSS excludes Express and PostgreSQL, while CPU time includes the worker's threads.

| Pages | Text elapsed | Text CPU | Text peak RSS | Scanned elapsed | Scanned CPU | Scanned peak RSS |
| ----: | -----------: | -------: | ------------: | --------------: | ----------: | ---------------: |
|     1 |        1.9 s |    1.6 s |        88 MiB |           6.5 s |       6.9 s |          196 MiB |
|     5 |        1.8 s |    1.4 s |        91 MiB |          13.1 s |      14.6 s |          241 MiB |
|    10 |        2.2 s |    1.7 s |        90 MiB |          20.0 s |      22.3 s |          247 MiB |
|    20 |        2.2 s |    1.6 s |        92 MiB |          42.0 s |      39.0 s |          233 MiB |

A separate run reached 251 MiB of peak worker RSS and took 35.4 seconds for 20 scanned pages. Text and OCR recovered all expected source rows. There were no parser temporary files. Fixture PDFs ranged from about 2.7 KiB to 536 KiB. Cancellation and deadline tests terminated the child process. The API admits one running PDF attempt and returns 429 at saturation. The spreadsheet parser retains its separate execution limit.

The benchmark covers synthetic tables and measured local hardware. Dense statements, lower quality scans, the combined API/worker footprint, and workload latency during OCR on the target host need deployment verification. Budget at least 1 GiB for initial API-plus-worker evaluation and measure before selecting capacity. A 512 MiB deployment is unverified. Run `npm.cmd run benchmark:pdf --prefix backend -- --compiled` after building the backend. [Release gates](PRODUCTION_READINESS.md)

During a two-page OCR smoke test, three loopback liveness requests returned HTTP 200 in 6–17 ms and three database readiness requests returned HTTP 200 in 23–251 ms. An initial cold readiness call on the busy test machine returned 503 at about 2.1 seconds, before OCR began. The database timeout stayed unchanged.

### Phase 6I compiled worker sweep

This local sweep measured the worker peak and sampled its Node benchmark parent every 50 ms. The combined column sums both individual peaks, which may occur at different times. The parent includes the fixture generator and orchestration. A full API and database deployment has additional memory and workload requirements.

| Pages | Text elapsed | Text combined upper estimate | Scanned elapsed | Scan worker peak RSS | Scan combined upper estimate |
| ----: | -----------: | ---------------------------: | --------------: | -------------------: | ---------------------------: |
|     1 |       1.17 s |                      205 MiB |          2.30 s |              209 MiB |                      356 MiB |
|     5 |       0.71 s |                      209 MiB |          9.03 s |              233 MiB |                      393 MiB |
|    10 |       0.73 s |                      213 MiB |         15.50 s |              236 MiB |                      392 MiB |
|    20 |       0.76 s |                      214 MiB |         23.51 s |              249 MiB |                      434 MiB |

All eight files completed with every expected source row and zero omitted pages. Earlier scans took longer on the same workstation. Host limits of 512 MiB, 1 GiB, and 2 GiB still require controlled staging measurements.

### Phase 6I local API and worker sample

A separate authenticated five-page OCR run used the local Express source build, the guarded PostgreSQL test service, and a Windows working-set sampler. Across nine samples, the API process and its active PDF worker reached a simultaneous **757 MiB**. Their individual peaks were 322 MiB and 502 MiB and occurred at different times. The API process included the test fixture. The total excludes PostgreSQL and the sampling process.

The job became ready in 19.3 seconds and exposed all eight expected source rows, with no omitted pages. The liveness and authenticated workspace reads both returned HTTP 200 on each polling cycle. The paired reads took 61–170 ms. An initial probe stopped before OCR during fixture setup following a loopback timeout and a separate registration error. The successful run used the existing timeouts. The source-mode figures and compiled benchmark describe different processes and workloads. Production API memory still needs a controlled test on the deployment host.

## Categorization and statement review

The Windows benchmark repeats eight labeled fictional descriptions. Five are ordinary merchants or bills with a known workspace category. Three are unknown, personal-address, or ambiguous cash movements with an expected abstention. The corpus preserves original text and contains distinct references, dates, and paise amounts with no intended duplicates. Rows with a category suggestion and rows requiring review both count toward the expected outcome.

|  Rows | Category suggestions | Correct outcomes | Uncategorized or deferred | Wrong high-confidence suggestions | Categorization | Duplicate pass | In-memory confirmation |
| ----: | -------------------: | ---------------: | ------------------------: | --------------------------------: | -------------: | -------------: | ---------------------: |
|   100 |                   64 |              100 |                        36 |                                 0 |        14.7 ms |         5.0 ms |                48.9 ms |
|   500 |                  314 |              500 |                       186 |                                 0 |        17.8 ms |        12.9 ms |                64.4 ms |
| 1,000 |                  625 |            1,000 |                       375 |                                 0 |        29.2 ms |        28.5 ms |               103.4 ms |
| 2,000 |                1,250 |            2,000 |                       750 |                                 0 |        59.7 ms |        38.2 ms |               191.7 ms |
| 5,000 |                3,125 |            5,000 |                     1,875 |                                 0 |       172.8 ms |       123.4 ms |               640.4 ms |

The CSV runs at 100, 500, and 1,000 rows extracted every expected row, date, amount, direction, and description and reported one ordering warning apiece. This corpus tests known patterns and abstention behavior. It does not establish population accuracy or bank compatibility. The in-memory run used 220–237 MiB RSS including fixture generation and the Node process, with zero database queries. The 2,000 and 5,000 sizes exercise the in-memory engine. The file cap includes the header, so a 5,000-row upload is outside the supported workflow. [Categorization and bank verification](CATEGORIZATION.md)

### Statement review regression run

The statement review run verified every extracted date, amount, direction and description in the fictional CSV corpus. Categorization remained correct for all labeled examples and abstained on the expected ambiguous movements. Times below describe the in-memory pipeline on the Windows development machine during verification. They exclude browser rendering and network time.

|  Rows | Categorization | Duplicate pass | In-memory confirmation |
| ----: | -------------: | -------------: | ---------------------: |
|   100 |          29 ms |           8 ms |                 198 ms |
|   500 |          73 ms |          29 ms |                 187 ms |
| 1,000 |          91 ms |          54 ms |                 345 ms |

### Guarded PostgreSQL benchmark

These times include the HTTP path, authorization, workspace reads, and the corresponding review or confirm operation. PostgreSQL queries were counted on the restricted test connection pool. The classifier and duplicate checker work on the records already loaded in the authorized snapshot.

| Extracted rows | Review | Review queries | Confirm and commit | Confirm queries | Posted rows | Process RSS sample |
| -------------: | -----: | -------------: | -----------------: | --------------: | ----------: | -----------------: |
|            100 | 115 ms |             30 |             354 ms |              43 |          64 |            271 MiB |
|            500 | 225 ms |             30 |             507 ms |              43 |         314 |            276 MiB |
|          1,000 | 173 ms |             30 |             813 ms |              45 |         625 |            285 MiB |

With 500 active exact rules, a separate 1,000-row pass took 46 ms and matched 125 rows. The 5,000-row in-memory pass took 146 ms and matched 625 rows. There were zero category errors in the high-confidence rule matches on this fixture. [Local benchmark commands](LOCAL_DEVELOPMENT.md)
