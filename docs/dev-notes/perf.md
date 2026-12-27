# api_overview load performance (2026-12-27, branch `perf-overview`)

## Production baseline (before this branch)
wrk2, 8 threads, 100 connections, 45 s, against `https://puzzle-solv.ing/api_overview/`.
Production gunicorn: `--worker-class gthread --workers 8 --threads 2`, DEBUG off.

| metric | value |
| --- | --- |
| throughput reached | 267 req/s |
| latency p50 / p90 / p99 | 2.64 s / 6.05 s / 7.82 s |

The latency spread climbs evenly from 0.1 s to 9.7 s, which is the signature of a target rate (`-R`) above capacity. wrk2 measures from
each request's scheduled send time, so most of that latency is backlog. Capacity is the 267 req/s figure.

py-spy (one worker, request threads only):
- ~20% of the time was spent waiting in `psycopg_pool ConnectionPool.getconn()`. Recent commits had flipped the pool `max_size` between 1 and 2,
  and with 2 threads per worker and a pool smaller than 2, the threads queue.
- Most of the rest went to waiting on ~12 small queries of similar cost (round-trip bound, not one slow scan).
- Locally, cProfile showed that the CPU was dominated by ORM model instantiation (~574 model objects per request) and the tags prefetch.

## Changes
1. `a445a34`: the pool has `min_size = max_size = 2`, one connection per gthread thread, opened up front.
2. `4075d98`: `api_overview` reads with `values()`/`values_list()` instead of model instances. The JSON is byte-identical.
3. `617c1e7`: the user-independent part is kept in process memory for `OVERVIEW_CACHE_SECONDS` (5). A hit runs 3 queries instead of 12.
   Opened/unopened flags are always fresh. Everything else can be up to 5 s stale (the page polls every 60 s).

## Local results (this dev box: 2 cores, gunicorn gthread 2x2, DEBUG off, closed-loop load with 8 connections, generator on the same box)

| state | req/s | p50 | p90 | p99 |
| --- | --- | --- | --- | --- |
| before (pool 1/2) | 43 | 184 ms | 268 ms | 359 ms |
| + pool 2/2 | 44 | 176 ms | 239 ms | 333 ms |
| + values() | 103 | 84 ms | 128 ms | 158 ms |
| + 5 s shared cache | 330 | 23 ms | 35 ms | 49 ms |

Harness: a settings module that imports `solving.settings` with DEBUG off, a session cookie created via `SessionStore`, and a small asyncio
keep-alive load generator. Output was checked identical to the baseline for 3 users × every `?hunt=` value.

## To validate in production
Deploy `perf-overview` and restart gunicorn. Rerun the same wrk2 command (the same `-R`, and also a higher `-R` to find the new ceiling),
and capture nginx logs and py-spy again. Compare against the table above.
