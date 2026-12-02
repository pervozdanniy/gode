---
title: "GODE v1: goroutines with JIT at least as fast as worker_threads"
labels: [wayfinder:map]
---

# GODE v1: goroutines with JIT at least as fast as worker_threads

The tracker is local markdown. Tickets live in `.wayfinder/tickets/`, and each one carries `status`, `assignee` (the claim) and `blocked-by` in its frontmatter. The **frontier** is the set of tickets with `status: open`, an empty `assignee`, and only closed tickets in `blocked-by`. A ticket's answer is written into its own file under a `## Resolution` section, and then its status is set to `status: closed`.

## Destination

A GODE v1 specification: decisions on the Isolate model, shapes and in-place object mutation, feedback merging, JIT, GC modes (all three), locks, race fault, the scheduler and the API, plus an ordered implementation plan that can be handed to agents piece by piece. Final criterion: on every workload in the suite and for every N in {1, 2, 4, 8}, goroutines with JIT are no slower than N worker_threads with JIT, while the goroutines' memory stays truly shared.

## Notes

- The map plans; it does not implement. The exception is task tickets that unblock decisions.
- Starting point: `docs/research-gap-analysis.md`. Glossary: `docs/gode/GLOSSARY.md`. ADRs: `docs/gode/adr/`.
- Call the "grilling" and "domain-modeling" skills in every session. Research tickets are resolved with the "research" skill in the same session. Results go to `docs/gode/research/<id>-<slug>.md`, and the ticket links to that file. No separate branches: all work happens on the `gode` branch and lands as one feature commit.
- The data model is **full sharing** (ADR 0001). Races in user code are the user's responsibility, but a crash must become a **race fault**, never a bare SIGSEGV. GODE must handle **engine-internal sharing** (shapes and the like) correctly and fast (ADR 0003).
- V8 changes take the form of a plugin (ADR 0002), and the build flag is mandatory. Header changes are batched, and entry points are laid down in advance. Main-thread speed at upstream level until `go()` is called is desirable but can be sacrificed.
- The core principle is a minimum of locks and synchronization. Prefer per-M state merged at safepoints or idle time, and lock-free algorithms.
- JIT: one version of the code for all threads (option (a)). Each M has its own feedback, which is merged into the canonical feedback. Invariant: an M never writes to canonical feedback.
- The main thread runs JS fully in parallel with goroutines.
- GC: all three modes must be supported:
  - Scavenger + Mark-Compact. Today goroutines allocate straight into old space, which is slow.
  - Minor MS + Mark-Compact. Goroutines have NewSpace, promotion happens when a goroutine is suspended, and speed is decent. Memory synchronization with shared objects is still an open question.
  - Sticky mark-bits. Requires rebuilding V8 with `v8_enable_sticky_mark_bits`, and is considered the most promising mode.
- The scheduler stays as close to the Go model as possible: goroutine locality, work-stealing, and so on.
- Benchmarks: N ∈ {1, 2, 4, 8}. The reference workload is `test_go.js` (arrays, dynamic keys, `Map`, classes).
- Platform: x64 Linux.

## Decisions so far

<!-- one line per closed ticket: [title](path): gist of the answer -->

- [Which V8 paths derive the Isolate from r13 or read beyond IsolateData](tickets/02-isolate-derivation-survey.md): the fake Isolate has one source (`kIsolateAddress`, two lowering points in `macro-assembler-x64.cc`); 331 C++ `BUILTIN()`s, the API builtins, the deoptimizer and ~35 C calls are not covered; JIT addresses every external reference r13-relatively; candidates are (c′) a single lowering point plus `real_isolate_`, and/or (a′) an alias mapping of the Isolate. (b) is a rewrite.
- [Choosing the Isolate model for M-threads](tickets/03-isolate-model.md): C++ on an M only ever sees the real Isolate (`real_isolate_` at the `kIsolateAddress` lowering point); r13 points at an Isolate view (private first G bytes, the rest shared with the real Isolate); two implementation steps, each gated by a benchmark (ADR 0004).

## Not yet specified

- The order in which JIT tiers are enabled (Sparkplug → Maglev → TurboFan) and the criteria for moving between them. Depends on the Isolate model and on deoptimization.
- The plan for per-M allocation and collection in each GC mode. It will come after "Unified model for supporting the three GC modes". The existing `docs/per-m-minor-gc-plan.md` needs revisiting.
- A Go-style scheduler: parking on each M separately instead of one shared semaphore, yield into the local queue, deleting dead Gs without the main thread, spawn cost.
- API: result and error from `go()`, channels, Mutex/WaitGroup that park the goroutine, async/Promise inside goroutines.
- Buffer, `util.inspect`, `e.stack` in goroutines. The Isolate model (ADR 0004) removes the fake Isolate from these paths; what remains is the thread safety of Node bindings and the Isolate state they touch once they receive the real Isolate.
- Instability under allocation load in `--jitless` (a crash at P=4): localize it once the stress suite exists. Along with it: deterministic crashes not attributed to the Isolate model (generator `for…of`, `Buffer.from`, stack overflow), see §3 of `docs/gode/research/02-isolate-derivation-survey.md`.

## Out of scope

- "Explicitly shared" objects (shared structs) as an optimization on top of full sharing: possibly a separate map after v1.
- I/O from goroutines (netpoller, per-M uv_loop, Phases 4–5 of `plan.md`).
- Preemptive scheduling.
- The rename to Co (Phase 7).
- Platforms other than x64 Linux.
- Separate JIT code for each M (option (b)).
