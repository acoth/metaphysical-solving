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

## Production results (wrk2 from a laptop, 45 s runs)

| deployed | wrk2 | throughput | p50 | p99 |
| --- | --- | --- | --- | --- |
| master `53ecce9` | -c100, over capacity | 267 req/s (ceiling) | 2.64 s (backlog) | 7.82 s |
| `cbc3abe` (pool, values(), shared cache) | -c100, same -R | 300 req/s (kept up) | 138 ms (mostly network RTT) | 261 ms |
| `cbc3abe` | -c200 -R1500 | 874 req/s (ceiling) | backlog | backlog |
| `55b26ae` (+ Unix socket) | -c200 -R1500 | 932 req/s (ceiling) | backlog | backlog |

At 932 req/s (pidstat, 4C/8T box): the 8 gunicorn workers use ~73% CPU each (~5.9 CPUs), with ~23% run-queue wait.
The 16 postgres backends use ~4% each (~0.65 CPU in all). The box is CPU-bound in Python, not in the database: about 6 ms of
gunicorn CPU per request. That is mostly Django's fixed per-request cost (middleware, auth lookup, compiling 3 ORM queries,
JSON, gunicorn access log). The time py-spy shows in psycopg send/wait is mostly threads waiting for the GIL or for a CPU, since
Postgres is nearly idle.

## To validate in production
Deploy `perf-overview` and restart gunicorn. Rerun the same wrk2 command (the same `-R`, and also a higher `-R` to find the new ceiling),
and capture nginx logs and py-spy again. Compare against the table above.

# /overview/ page (2026-12-27, branch `perf-pages`, on top of `perf-overview`)

## Production baseline
wrk2 -c200 -R1500 against `/overview/`: a ceiling of **418 req/s** (backlog latency), about 62 KB per page. In py-spy, `render()` was 60% of
request time, two-thirds of it in queries made lazily by the shared header (`infoheader.html`).

## Findings
- **The Zulip activity check never rechecked Zulip** (`zulip_user_account_active`). Once the stored `active_checked` was more than 5 days old,
  the user was sent to the "log in to Zulip" page on every visit, permanently. Users with no stored time made a Zulip API call on every page
  view, because constructing `zulip.Client()` does an HTTPS `get_server_settings` (~140 ms). The production wrk2 user had a fresh stored time,
  so the load test didn't show this.
- The header made 6 queries: the profile, its location and active hunt separately, all locations, all hunts, and the current hunt.

## Changes
1. `8fa04f9`, `dc55080`: the Zulip check trusts a stored time only while it's within the window and otherwise asks Zulip. An "inactive" answer isn't
   cached, so a user is let in on their first click after logging in to Zulip. Users with no Zulip account return before any query or Zulip call. One client is kept per thread. If Zulip is unreachable,
   the user is let in.
2. `13dc15f`: the profile is loaded once per request with `select_related` (the `puzzles.context_processors.profile` context processor),
   and hunts, locations and the current hunt are kept per process for `PAGE_HEADER_CACHE_SECONDS` (10).

Queries per page: overview 8 → 2, puzzle 8 → 3, whowhat 11 → 6, unloved 7 → 2, hints 10 → 5. HTML is identical.

## Local results (2 cores, gthread 2x2, 8 keep-alive connections)
`/overview/`: ~205 → ~315 req/s, p50 ~39 → ~30 ms. These are the best of 3 runs. In some runs gunicorn puts most of the long-lived
connections on one of its 2 workers, which gives ~175 req/s whatever the code; production behind nginx with 8 workers doesn't have this.

## Not done
Moving `overview.html`'s ~47 KB of inline JS/CSS into static files would shrink the page and its render cost. This is a frontend refactor.

# api_motd, api_puzzle, api_log_a_view (2026-12-28, branch `perf-endpoints`, on top of `perf-pages`)

## Production baseline (wrk2 -c200 -R1500, all requests for one user and one puzzle id)
| endpoint | ceiling | queries |
| --- | --- | --- |
| `api_motd` | 1221 req/s | 2 (auth + the whole Config row) |
| `api_log_a_view/99` | 781 req/s | 4 (auth, Puzzle, AccessLog get_or_create, full-row UPDATE) |
| `api_puzzle/99` | 267 req/s | 13 (auth, 3 choice lists, puzzle + 3 prefetches, 2 for solvers, files, 2 answer lists) |

These numbers overstate some costs and understate others. Every request goes to one puzzle and one AccessLog row, so `api_log_a_view` also
queues on that row's lock, and any per-puzzle cache would always hit. In real use, `api_motd` is the most frequent request (every page,
every 20 s); `api_puzzle` and `api_log_a_view` come once per open puzzle tab per 60 s.

## Changes
1. `cdd15a3`: the motd is reused per process for `MOTD_CACHE_SECONDS` (5), so a hit runs only auth. Saving or deleting a Config,
   Tag/Status/Priority or Hunt/Location clears the matching per-process cache in the worker that saved it.
2. `29f581e`: in `api_puzzle`, the choice lists are cached per process, recent solvers come from one joined query, files are read as values,
   and the queued and wrong answers come from one UNION ALL query. 13 → 8 queries. Responses are byte-identical.
3. `3f589d2`: `api_log_a_view` uses `AccessLog.log_view(puzzle_id, user)` and doesn't load the Puzzle, and its UPDATE writes only the session
   columns. 4 → 3 queries. An unknown puzzle returns 404 (was a 500). Duplicate logs no longer raise. The arithmetic was checked against the old
   code.

## Local results (2 cores, gthread 2x2, 8 connections, best of 2 runs)
| endpoint | before | after |
| --- | --- | --- |
| `api_motd` | 669 req/s | 921 req/s |
| `api_puzzle/75` | 128 req/s | 150 req/s |
| `api_log_a_view/75` | 307 req/s | 353 req/s |

`api_puzzle` is now dominated by the fixed cost of its 8 queries (ORM compilation plus a round trip each; the 3 prefetches cost most).
Merging further would need Postgres-only SQL (the tests run on SQLite).

## Production results after `8fba616` (wrk2 -c200 -R1500)
| endpoint | before | after |
| --- | --- | --- |
| `api_motd` | 1221 req/s | 1431 req/s |
| `api_puzzle` | 267 req/s (one id) | 361 req/s (random ids) |
| `api_log_a_view` | 781 req/s (one id) | 922 req/s (random ids) |

The random-id runs use `~/wrk-random-ids.lua`, with an ids file listing the current hunt's puzzles. These two routes take no trailing slash, and a
first attempt that added one got 404 for every request. Part of `api_log_a_view`'s gain is probably that the writes no longer all hit one row.
`api_motd` is now ~2% view code; the rest is the fixed cost of an authenticated request.

At that point, 52% of `api_puzzle` was the main lookup, and ~70% of that was `prefetch_related` machinery. `ad60090` replaces the prefetches
with plain queries (still 8 queries, byte-identical output): 11.5 → 10.3 ms per request in-process. Not yet measured in production.
