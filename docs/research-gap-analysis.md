# GODE: what remains to reach the goal (gap analysis)

> Date: research on the `gode` branch, HEAD `be7566f8129` plus the uncommitted patch `deps/v8/src/objects/map-updater.cc`.
> Sources: branch code (`git diff f657bb8ed86 HEAD`, base is Node 24.14.0 / V8 13.6), `AGENTS.md`, `plan.md`, `docs/per-m-minor-gc-plan.md`, measurements on `out/Release/node` (16 cores, WSL).

## The goal (as stated)

1. Speed comes first.
2. Multithreaded JS execution as lightweight goroutines, adapted to JS.
3. As few mutual locks as possible.
4. Every JS feature works, including the JIT.

## Short conclusion

The foundation is in place: M-threads, fcontext switching, work-stealing, per-M `IsolateData`, LocalHeap + safepoints, GC roots for yielded stacks, per-M FeedbackVector, allocation into the shared PagedNewSpace. On pure compute code in `--jitless`, scaling is almost linear.

Three large blocks are still missing, and they are linked:

- **JIT on M-threads.** Without it, 4 interpreter threads give roughly the speed of one thread with JIT (measurement below), so the "speed" goal hinges on this.
- **The "fake Isolate" model.** The per-M `IsolateData` is a copy that is not embedded in an `Isolate`. So `r13 - kRootRegisterBias` points at garbage, and every V8 path that derives `Isolate*` from the root register breaks: CEntry, API callbacks, builtins that touch fields outside `IsolateData`. Buffer, `e.stack` and `util.inspect` all grow from this, as do most of the deoptimizer crashes. Today it is handled by point patches (66 `v8_goroutine_thread` sites in 25 V8 files outside `goroutine-*`), and that list will only grow.
- **Global locks on hot paths**, some of them blocking (not safepoint-aware), which means potential deadlocks with GC.

## Measurements (taken during this research)

The scripts are in `/tmp/gprobe/` (throwaway). Loop: `s = (s + j*7) | 0`, 20M iterations, 8 tasks.

| Configuration | Time |
|---|---|
| inline, main thread, `--jitless` | 2476 ms |
| inline, main thread, JIT | 1034 ms |
| `go`, GOMAXPROCS=1, `--jitless` | 2612 ms |
| `go`, GOMAXPROCS=4, `--jitless` | 954 ms |
| `go`, GOMAXPROCS=4, no `--jitless` (function not warmed up on main) | 1065 ms |
| `go`, GOMAXPROCS=4, no `--jitless`, function warmed up on main (3 calls) | **SIGSEGV, 3 out of 3 runs** |

Allocation workload (16 tasks × 300K `{j, s:'k'+j}` + 1000 keys in an object):

| Configuration | Time |
|---|---|
| inline, `--jitless` | 1024 ms |
| inline, JIT | 791 ms |
| `go`, P=1, `--jitless` | 893 ms |
| `go`, P=4, `--jitless` | SIGSEGV (1 out of 1) |
| `go`, P=8, `--jitless` | 377 ms |

What follows from this:
- Without JIT, 4 threads ≈ 1 thread with JIT. Until M-threads execute optimized code, the parallelism gain is eaten up.
- If the main thread has already optimized a function, a goroutine that calls it crashes. In a real application the hot functions are always warmed up on main, so without `--jitless` this is a guaranteed crash.
- Under allocation load there is instability even in `--jitless` (a crash at P=4). I did not measure the frequency: the series of repeated runs was interrupted.

## Gaps along the goal's axes

### A. JIT (goal 4, and through it goal 1)

**Current state:**
- Tier-up is never triggered from M-threads: on an M-thread, `BytecodeBudgetInterrupt` does not call `OnInterruptTick` (`deps/v8/src/runtime/runtime-internal.cc`, the `if (v8_goroutine_thread)` branch).
- `HandleInterrupts` on an M-thread clears `INSTALL_CODE`/`INSTALL_MAGLEV_CODE`/`INSTALL_BASELINE_CODE` without executing them (`deps/v8/src/execution/stack-guard.cc`).
- An M-thread still executes code optimized on main through `JSFunction::code`. Deoptimization on an M-thread crashes (measurement above, and AGENTS.md "JIT tier-up crash").

**What is missing:**
1. **Safely executing code optimized on main.** This is the minimal step. It needs:
   - The `Deoptimizer` on an M-thread: it reads `isolate->...` through the fake Isolate. It needs the real Isolate and per-M `thread_local_top` / materialized objects.
   - Lazy deopt: code is marked on main, while frames of that code live on goroutine mmap stacks. `Deoptimizer::DeoptimizeMarkedCode` walks only the stacks of threads V8 knows about, so stacks of yielded and running goroutines must be added to that walk.
   - Code dependencies (`DependentCode`): optimized code depends on Maps staying stable, while goroutines change Maps in parallel. Invalidation will happen on another thread while the code is executing.
2. **Tier-up from goroutine feedback.** Per-M FVs are invisible to the compiler, because it reads `JSFunction::feedback_vector()`, i.e. the canonical FV. Options:
   - (a) merge per-M feedback into the canonical FV and optimize on main or in the background (one code for all threads, simpler);
   - (b) per-M code, as in `plan.md` Phase 2.2. This is expensive: it needs a separate code space per thread, and `JSFunction::code` is one per closure.
   By cost, (a) is closer to realistic; a separate ticket should decide this.
3. **Sparkplug** is the cheapest tier: it makes no speculative optimizations, so it has almost no deopts. It is the candidate for the first "JIT working in goroutines". The `concurrent_sparkplug` flag exists in this V8 version (`flag-definitions.h:1109`).

**A non-obvious problem I found in the code:** `v8_goroutine_deep_compile_script` compiles the script of *the function that `_go` received*. But `_go` receives the wrapper `() => { try { fn(...args) } ... }` from `lib/internal/goroutine.js:90`. So what gets precompiled is the internal script `lib/internal/goroutine.js`, not the user code. User functions are compiled lazily on M-threads through `Runtime_CompileLazy` under a global `std::mutex g_compile_mutex` (`deps/v8/src/runtime/runtime-compiler.cc:29,87`). Consequences:
- a blocking mutex around code that allocates — the same "lock + safepoint" deadlock class already fixed in `goroutine-shape-lock.cc`;
- the main thread compiles without this mutex along other paths (`Compiler::Compile` from the API, background compile finalization), so the mutex does not exclude a race with main on `ReusableUnoptimizedCompileState`;
- the comment in `g.cc` ("Runtime_CompileLazy is never triggered from worker threads") does not match reality.

### B. Hot-path speed (goal 1)

1. **Every function entry on an M-thread makes a C call** to `v8_goroutine_resolve_feedback` from `InterpreterEntryTrampoline` (`builtins-x64.cc:1213`), and inside it does `std::unordered_map::find` by `sfi->unique_id()` (`goroutine-feedback.cc`). For code with small functions this is tens of nanoseconds per call. Options: keep the per-M FV in a slot indexed from `IsolateData` (an array by id and a direct load with no C call), or in a per-M `ClosureFeedbackCellArray`.
2. **Per-M FVs accumulate forever**: the PersistentHandle in `fv_cache_` is never released, so bytecode and FVs cannot be flushed, and memory grows with the number of unique functions.
3. **The cache key is the SFI, not the closure.** All closures of one function share the per-M FV of the first closure, including its `closure_feedback_cell_array` and `parent_feedback_cell` (`goroutine-feedback.cc`, `CreatePerMFeedbackVector`). Inner closures created from a second instance of the outer function will get FeedbackCells from the first. This is not necessarily a crash, but the behavior differs from V8.
4. **For the first 65536 budget units a goroutine writes ICs into the canonical FV**, until its per-M clone is created. These writes race with main and with other M-threads. `SetFeedbackPair` also takes `isolate()->feedback_vector_access()`: a blocking `base::Mutex` shared by all threads (`feedback-vector.cc:565`).
5. **Allocation.** Phase 0 of per-M Minor GC: a NewSpace LAB refill now *unconditionally* takes `paged_space()->mutex()`, on main too (`main-allocator.cc:555,671`). That is a global serialization point on every refill. Phases 1–4 of `docs/per-m-minor-gc-plan.md` (per-M pages, free list, collector) have not started.
6. **GC is stop-the-world for all Ms**, and only main performs it (`heap.cc`: `CollectGarbageFromAnyThread`). If main is busy with synchronous JS, goroutines that need memory wait for it. The pause grows with the number of Ms.
7. **Scheduler:**
   - `YieldG` puts the goroutine through `Schedule` into another thread's queue round-robin (`context.cc:163`), so yield = migration between threads and a cold cache. The per-M GC plan (Phase 2) already records this as "yield → local queue".
   - One shared `uv_sem_t goroutine_sem_` for all Ms (`runtime.cc:141,356`) creates a thundering herd and forced the two-phase shutdown. Go uses per-M parking (futex/note on the M).
   - The global queue is under a mutex, and `StealHalf` allocates a `std::vector` on every attempt.
   - Dead Gs are deleted only on main via `uv_async` (`v8::Global::Reset`), so they pile up while main is busy.

### C. Locks (goal 3)

Global locks that goroutines pass through:

| Lock | Where | Type | Risk |
|---|---|---|---|
| `g_compile_mutex` | `runtime-compiler.cc:29` | blocking `std::mutex` | deadlock with safepoint, serialized compilation |
| `paged_space()->mutex()` | `main-allocator.cc:555,671` | blocking `base::Mutex` | contention on every LAB refill, for main too |
| `feedback_vector_access` | `feedback-vector.cc:565` | blocking | shared by all IC pairs |
| `g_map_transition_mutex` | `goroutine-shape-lock.cc:22` | try_lock + Safepoint spin | global for all Maps; spins under load |
| `map_updater_access` | `map-updater.cc` (uncommitted) | try_lock + Safepoint spin | same |
| `write_mutex` | `goroutine_wrap.cc` (`WriteFdSync`) | blocking | all goroutine output is serialized |
| `global_mutex_`, `dead_mutex_`, stack pool | `src/goroutine/*` | blocking | outside V8, but on the spawn/steal path |

Direction: a lock should be per-M, lock-free, or at least safepoint-aware. A single `GoroutineSafeMutex` primitive is needed instead of copies (today the same try_lock + spin pattern is written out in both `goroutine-shape-lock.cc` and `map-updater.cc`). Map transitions can be made more fine-grained: a lock on the parent Map (striped locks by address) instead of one global lock.

### D. Correctness and "every JS feature" (goal 4)

1. **The fake Isolate is the root cause of a whole class of bugs.** `CreatePState` does a `memcpy` of `IsolateData` into a separate `aligned_alloc` (`goroutine-thread-state.cc`), and in the release build `kPadding = 0` (line 89). Anything that computes `Isolate*` from r13 or reads `Isolate` fields beyond `IsolateData` gets garbage. Individual consequences:
   - Buffer/TypedArray (KI-8);
   - `e.stack` / `ErrorStackGetter`;
   - `args.GetIsolate()` in any Node C++ binding (`goroutine_wrap.cc` already works around this by hand);
   - the deoptimizer.

   Systemic options to compare:
   - (a) a per-M **full Isolate-sized stand-in object**, with `IsolateData` at the correct offset and the remaining fields proxying or copying the real Isolate. Then `r13 - bias` yields an address where fields beyond IsolateData are valid.
   - (b) move all per-thread V8 state into TLS so that r13 points at the real `IsolateData`, and per-thread fields (LAB, stack limit, handle scope, budget) are read through a separate register or TLS. This diverges less from V8, but requires patching codegen.
   - (c) keep applying point patches. The cheapest option right now, but the list has no end.
2. **Per-Isolate structures without thread protection** that are not yet worked around: `relocatable_top` (`isolate.h:539`, KI-7), caches (`DescriptorLookupCache` is already bypassed), `CompilationCache`, `RegExp` caches, `Debug`, `counters` (partly bypassed). An audit of the per-Isolate fields touched by the interpreter and runtime is needed.
3. **Shared JS objects are mutated "on read".** In V8 even a read can change an object in place: `String::Flatten` (cons → flat), `MakeThin` during internalization (`deps/v8/src/objects/string.cc:134`), Map migration away from a "deprecated" Map (`MapUpdater`), elements switching to dictionary. Two goroutines reading the same string or object can race. V8 has a ready model for this: shared heap + `--shared-string-table` + `--harmony-struct` (shared structs/arrays, `flag-definitions.h:278,1140`). GODE needs to decide which data-sharing model it adopts:
   - "everything shared, as in Go" — then this class of races has to be closed inside V8;
   - "shared only explicitly" (shared structs, channels with copying or ownership transfer) — then it is closer to V8 and cheaper in locks.
4. **Not supported in goroutines** (per the code and AGENTS.md; I did not check whether Promises work in goroutines):
   - `async/await` and Promises: there is one microtask queue per Isolate, and `HandleScope` on M-threads skips microtask callbacks (`api.cc`);
   - timers, any libuv I/O;
   - `require` inside a goroutine;
   - `e.stack`, `util.inspect`, Buffer;
   - returning a result or an error to the caller (KI-9): today `go()` returns a number;
   - channels: `channel.cc` is a stub with `TODO: Block sender`;
   - blocking primitives (Mutex/WaitGroup) that park the goroutine, not the thread;
   - preemption: there is only the cooperative `goyield()` plus budget-based safepoints. A long-running goroutine never yields its M to other goroutines.
5. **Stability.** Under allocation load there is a crash even in `--jitless` (measurement above). Before building further, a stress suite is needed (ASAN + repeated runs at P=2/4/8/16); otherwise regressions from the JIT work will be indistinguishable from existing races.

## Proposed sequence

Dependencies, not deadlines:

1. **Stabilization and measurability.** A stress runner and a benchmark suite (compute, allocation, small calls, polymorphic ICs) with baseline numbers for main/JIT, main/jitless and goroutines. Without it the "speed" goal cannot be checked.
2. **Decision on the Isolate model** (D1). The deoptimizer, Buffer, stack traces and API callbacks depend on it — that is, almost the entire JIT block.
3. **Decision on the data-sharing model** (D3). The locks (C) and the amount of work on Map/string safety depend on it.
4. **Fix compilation:** deep-compile the user script rather than the wrapper, and a safepoint-aware compile lock or none at all.
5. **JIT, stage 1:** safely executing code optimized on main, plus deopt on an M-thread (A1), starting with Sparkplug.
6. **JIT, stage 2:** goroutine feedback feeding tier-up (A2a).
7. **Hot path:** feedback lookup without a C call (B1), per-M allocation and Minor GC (B5, the existing plan), local yield (B7).
8. **Features:** Promise/async in goroutines, result/error from `go()`, channels and primitives, I/O via main or a per-M loop.

## Open questions for the author

- Which data-sharing model is the target: "everything shared" as in Go, or "shared only explicitly" (shared structs / passing through channels)? This affects the amount of work the most.
- In what sense does the JIT "work": goroutines execute code optimized on main (one version of the code for everyone), or does each M-thread optimize from its own feedback?
- How far is it acceptable to diverge from upstream V8? Option D1(b) is the most correct, but has the largest codegen patch, which contradicts the "minimum changes in V8" rule.
- Which workloads count as targets for "speed": CPU-bound number crunching, allocation-heavy object processing, or server load with I/O?
