---
id: 11
title: "Inventory of locks and shared mutable Isolate state on hot paths"
labels: [wayfinder:research]
parent: map
status: open
assignee:
blocked-by: []
---

## Question

A complete list of locks (mutex, spin, try_lock) and mutable per-Isolate state that goroutines pass through on hot paths (interpreter, ICs, allocation, runtime functions, GC, scheduler): what it is, where, blocking or safepoint-aware, how often it is taken, and whether a safe per-M or lock-free alternative exists. Start from the table in section C and item D2 of `docs/research-gap-analysis.md`, including `relocatable_top`, caches, `feedback_vector_access`, `paged_space()->mutex()`.

See also: §2.3 of `docs/gode/research/02-isolate-derivation-survey.md` (per-thread Isolate fields outside IsolateData: `current_deoptimizer_`, `regexp_stack_`, BM tables, `date_cache_`, RNG, `entry_stack_`).
