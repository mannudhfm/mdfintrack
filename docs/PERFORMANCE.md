# Phase 5H performance benchmark

Node.js 22.19.0 on Windows 11, Intel Core i5-1035G1 with four cores and eight logical processors, and PostgreSQL 17.12 in Docker Desktop. Docker reported eight CPUs and 3.71 GiB memory. Requests used local HTTP and a guarded restricted test role. Times include database work and response processing. Development records were outside the benchmark.

Each synthetic workspace had one account and deterministic expenses spread over 365 dates. Read values are the median of three observations after one warmup. Writes, migration, and restore are single observations. The fixture excludes concurrent client load, WAN time, and large collections of recurring, event, and loan references. Other work on the host can affect timing.

```powershell
docker compose --profile test up -d --wait postgres-test
npm.cmd run benchmark:workspace --prefix backend
npm.cmd run benchmark:workspace --prefix backend -- 1000 10000
```

## Recorded results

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

## Observations and follow-up

- The initial 10,000-posting dashboard response was 312,391 bytes. Removing transaction arrays from its budget preview reduced the same response to 3,918 bytes.
- Batched replacement reduced the observed 1,000-posting migration from 4,458 to 432 ms and restore from 7,374 to 585 ms. The initial 10,000-posting migration returned HTTP 500. The batched run committed it in 4,009 ms.
- PostgreSQL used `ledger_date_idx` for the indexed date-range query with a 25-record limit in the 1,000-posting plan. A 50,000-posting transaction summary stalled during a warmup and was canceled before the recorded successful samples. The revised query looks up originals only for refunds. An `EXPLAIN ANALYZE` of its aggregate at 100,000 postings took 2,831 ms and performed zero original-row index scans for the expense-only workspace. A 12-second PostgreSQL statement deadline now bounds individual financial statements.
- The dashboard and other screens still request the full workspace projection when they require ledger details. The reference-only route fits transaction browsing and limits its startup data. Report and mutation paths still decode the full workspace to apply shared financial rules.
- Backups above the 10 MiB browser file cap cannot round-trip through the in-app restore flow. Use the PostgreSQL recovery procedure for larger archives. Large-ledger payload size, latency, and round-trip recovery limits should gate release scope. [Database recovery](RECOVERY.md) · [Production readiness](PRODUCTION_READINESS.md)
