---
id: 03
title: "Choosing the Isolate model for M-threads"
labels: [wayfinder:grilling]
parent: map
status: closed
assignee: pervozdanniy
blocked-by: [02]
---

## Question

Which model of per-M V8 state do we adopt so that the fake Isolate stops being a source of crashes (the deoptimizer, Buffer, `e.stack`, API callbacks), in plugin form per ADR 0002?

## Resolution

Decision: [ADR 0004](../../docs/gode/adr/0004-isolate-view.md). Facts: [02 research](../../docs/gode/research/02-isolate-derivation-survey.md).

- **Invariant:** every `Isolate*` that reaches C++ on an M is the real Isolate. Mechanism: a `real_isolate_` field in the per-thread prefix of IsolateData (main: itself; M: the real Isolate); `kIsolateAddress` is materialized as `movq dst, [r13 + real_isolate_offset]` in `MacroAssembler::LoadAddress`, `MacroAssembler::Move(Register, ExternalReference)` and `IndirectLoadExternalReference` (x64).
- **Isolate view:** the Isolate is allocated from a shared-memory handle; on an M, r13 points into a mapping where only the first G bytes are private (per-thread prefix 0–640 plus `goroutine_interrupt_budget`, padded to G) and the rest is the real Isolate's physical memory. This retires the "roots_table_ is a copy" invariant and the `is_marking` sync. G = shared-mapping granularity of the platform (Linux 4 KB, macOS arm64 16 KB, Windows 64 KB); V8's `OS::AllocateShared` already covers Linux, BSD, macOS, Windows and Fuchsia. On Windows arm64 the fallback is "`real_isolate_` only".
- **JIT:** root-relative addressing of external references is restricted to the Isolate's range; other references are absolute.
- **Old point patches** (`RUNTIME_FUNCTION` macro in `arguments.h`, `WriteUtf8`/`WriteUtf8V2`, `BackingStore::Allocate`, `RawMatch`, the `Isolate::Current()` branches in `BytecodeBudgetInterrupt*`/`Runtime_Allocate*`) are removed together with `real_isolate_`.
- **Header edits** go in one pass: `real_isolate_`, prefix padding to G, moving the budget, dropping the `arguments.h` macro.
- **Implementation order** (for the spec's plan):
  1. `real_isolate_` + the JIT range restriction + removal of the point patches. Gate: main thread without `go()`, upstream Node 24.14 vs GODE, with JIT and `--jitless`, on the suite from ticket 01 plus `benchmark/es`, `buffers`, `util`: ≤1% slower by geomean and ≤3% on any workload.
  2. Isolate view. Gate: not slower than step 1 at N ∈ {1, 2, 4, 8} (goroutines; `--jitless` now, JIT when available) and on the main thread; otherwise stay with step 1.
- **Outside the model:** per-thread state outside IsolateData (`current_deoptimizer_`, `regexp_stack_`, string-search tables, `date_cache_`, RNG, `entry_stack_`) goes to tickets 10/11; the unattributed crashes (generators, `Buffer.from`, stack overflow) go to ticket 01; thread safety of Node bindings once they receive the real Isolate stays in the fog.
