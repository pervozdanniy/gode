# Real Isolate in C++, Isolate view for generated code

On an M, generated code reaches the Isolate through the root register, while C++ receives an `Isolate*`, and today both point at a malloc'd copy of IsolateData (the fake Isolate). We split the two: every `Isolate*` that reaches C++ on an M is the real Isolate, loaded from a new IsolateData field `real_isolate_` at the one place V8 materializes `IsolateFieldId::kIsolateAddress`; the root register points at an **Isolate view**, a mapping of the real Isolate in which only the first G bytes (the per-thread fields) are private to the M and the rest (roots, external reference and builtin tables, the Isolate tail) is the same physical memory. G is the platform's shared-mapping granularity (4 KB on Linux, 16 KB on macOS arm64, 64 KB on Windows). This keeps upstream codegen unchanged on the hot path and removes the copied roots table instead of patching each consumer.

## Considered Options

- **Full shadow copy of the Isolate**: rejected; `heap_` is embedded by value and `factory()` is `this`, so allocation and counters would go to the copy.
- **Root register → real IsolateData, per-thread fields via TLS or a reserved register**: rejected; it adds a load to every stack check, inline allocation and CEntry, and embedded builtins cannot know the TLS offset, so it is a codegen rewrite (ADR 0002).
- **Point patches per entry point** (what we did): dropped; 331 C++ builtins, API callbacks, the deoptimizer and ~35 C calls were uncovered, and every new path was a new crash.
- **`real_isolate_` without the Isolate view**: kept as the fallback if the view measures slower, or on platforms where G pushes the roots table beyond a single-instruction offset (Windows arm64).

## Consequences

- The Isolate is allocated from a shared-memory handle (`Isolate::Allocate` hook); IsolateData's per-thread prefix is padded to G and `goroutine_interrupt_budget` moves into it.
- JIT code may address external references root-relatively only inside the Isolate; everything else is absolute.
- Per-thread state stored outside IsolateData (`current_deoptimizer_`, `regexp_stack_`, string-search tables, `date_cache_`, RNG) is not solved here.
- Rollout is gated by benchmarks: `real_isolate_` must keep main-thread JS within 1% geomean / 3% worst case of upstream; the view must not be slower than `real_isolate_` alone at N ∈ {1, 2, 4, 8}.
