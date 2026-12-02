## Project

GODE is a Node.js fork (Node 24.14, V8 13.6, x64 Linux) that runs JS in parallel as lightweight **goroutines** over fully shared memory inside one Isolate.

**Goal**: on CPU- and memory-intensive workloads, goroutines with JIT enabled are at least as fast as the same number of `worker_threads`, while the memory stays truly shared. Every other choice serves this goal: as few locks and as little synchronization as possible, with per-M state merged at safepoints or idle time and lock-free algorithms preferred.

- Workspace: `/home/pervozdanniy/Code/gode`, branch `gode`. All work lands on `gode` as one feature commit. Do not create extra branches.
- Build: `ninja -C out/Release node -j8` (ASAN: `ninja -C out/Asan node -j8`). `./node` is a symlink to `out/Release/node`.
- Worker count comes from `GOMAXPROCS` (default 1, max 256).
- Today goroutine code runs only with `--jitless`. Run tests and benchmarks with it until the JIT work on the map lands.

## Where the plan lives

- **The map**: `.wayfinder/map.md`, with tickets in `.wayfinder/tickets/`. It holds the destination, the standing decisions (Notes), what is decided, and what is still open. Read it before starting any non-trivial change. Run `/wayfinder .wayfinder/map.md` to take the next ticket.
- **Decisions and vocabulary**: ADRs in `docs/gode/adr/`, terms in `docs/gode/GLOSSARY.md`. Use the glossary terms (goroutine, M, shape, fake Isolate, race fault, …). The root `glossary.md` belongs to upstream Node.
- **Research results**: `docs/gode/research/<ticket-id>-<slug>.md`.
- **State of the code**: `docs/research-gap-analysis.md` (what works, what is missing, measured numbers). `plan.md` and `docs/per-m-minor-gc-plan.md` are older plans: use them as background on how things were built. Where they disagree with the map, the map wins.

## How to work

- **Explain the plan first.** Before writing code, describe which files change, the approach, and why. Ask when something is unclear. Start implementing only after the user confirms.
- **Show full build output.** Run `ninja` and other build tools unfiltered so the user sees real-time progress.
- **Measure speed claims** against the benchmark suite from the map (N ∈ {1, 2, 4, 8}, goroutines vs `worker_threads`, both with JIT). `test_go.js` is the reference workload: arrays, dynamic keys, JS `Map`, classes.

## Changing V8

Patch size in V8 is unlimited. The form is what matters (ADR 0002): goroutine support plugs into V8 as an add-on option behind a build flag, not as a rewrite of V8 subsystems.

- New V8-side logic goes into `deps/v8/src/execution/goroutine-*.{h,cc}`. Existing V8 files get only thin hooks that call into them.
- From V8 files, include only `src/execution/goroutine-flag.h` (the bridge header that declares the `v8_goroutine_thread` and `v8_goroutine_real_isolate` TLS). Code under `src/goroutine/` is out of reach for V8.
- Each header change triggers a multi-hour rebuild. Batch header edits, and when you touch a header, add the entry points the upcoming tickets will need in the same pass.
- To see every existing V8 patch, run `git diff f657bb8ed86 -- deps/v8`. `f657bb8ed86` is the upstream Node 24.14.0 base commit.

## Runtime invariants

These rules hold everywhere and cannot be seen from any single file.

- **Fake Isolate.** Each M has its own copy of `IsolateData`, which is not embedded in an `Isolate`, and r13 (kRootRegister) points at it. Any `Isolate*` derived from r13 (CEntry, `RUNTIME_FUNCTION`, `FunctionCallbackInfo::GetIsolate()`) is garbage on an M. Use `v8_goroutine_real_isolate` or `Isolate::Current()`. `RUNTIME_FUNCTION` already swaps in the real Isolate.
- **Per-thread accessors.** `isolate->isolate_data()` returns the main thread's data on every thread. Only `thread_local_top()`, `handle_scope_data()` and `handle_scope_implementer()` dispatch per-M through `tls_per_m_isolate_data`, so always go through these accessors. On an M, reach the stack guard via `g_active_p_state->isolate_data->stack_guard()`.
- **r13 restore.** `goroutine_entry()` sets r13 to the per-M `IsolateData`, and it is set again after every `YieldG()` resume.
- **Locks must let GC proceed.** On an M, a lock held around anything that can allocate or reach a safepoint is acquired with `try_lock()` plus a `LocalHeap::Safepoint()` spin (see `goroutine-shape-lock.cc`). A thread blocked in the kernel cannot park, so GC waits forever. Prefer per-M state or lock-free code to any lock.
- **Feedback.** Each M has its own feedback vector per function. The canonical vector is read by the optimizing compiler, and an M writes only to its own copy.
- **roots_table_ is a copy.** The per-M `IsolateData` has its own copy of the roots table, so after every GC safepoint the M re-copies it from main.
- **LocalHeap teardown** runs on the M that owns the LocalHeap, because write barriers use thread-local state.
- **Shutdown** is two-phase: `SignalStop()` on every M, then `JoinThread()` on every M, because all Ms share one semaphore.

## Data and GC model

- **Full sharing** (ADR 0001). Every object is visible from every goroutine and from the main thread, and the main thread runs JS in parallel with goroutines.
- **User races** are the user's job to synchronize. A fault they cause must surface as a **race fault**: a JS-visible fatal event that allows graceful shutdown, never a bare SIGSEGV. Engine-internal sharing, such as shape transitions and in-place string mutation, is GODE's job and must stay correct and fast (ADR 0003).
- **GC modes.** All three must work:
  - Scavenger + Mark-Compact. Goroutines currently allocate straight into old space, which is slow.
  - Minor MS + Mark-Compact (`--minor-ms`). Goroutines allocate in NewSpace and get promoted on suspend. Synchronization with shared objects is still open.
  - Sticky mark-bits (V8 build flag `v8_enable_sticky_mark_bits`). This is the most promising mode and is still to be researched.

## Using goroutines from JS

```javascript
const { go, goyield, goid, threadid } = require('goroutine');
go(fn, ...args);  // schedule a goroutine, returns its id
goyield();        // cooperative yield
goid();           // current goroutine id, 0 on the main thread
threadid();       // OS thread id of the executing M
```

Goroutines run pure JS computation. Supported today:
- `console.*` and `process.stdout`/`stderr.write`. They go through `writeFdSync`, a direct `write(2)`. Objects print as `[object Object]`.
- Uncaught exceptions inside `go(fn)`. They print `name: message` to stderr.

Not yet supported inside goroutines (tracked on the map):
- libuv I/O (`fs`, `net`, timers);
- `Buffer` and TypedArray creation;
- `util.inspect`;
- `e.stack`;
- Promises and `async`;
- `require`;
- returning a result from `go()`.

Example scripts live in the repo root (`test_*.js`, `bench_*.js`) and in `test/goroutine/`.

## ASAN build

Create it with `python3 configure.py --ninja --enable-asan && mv out/Release out/Asan`. Goroutine stacks are 256KB under ASAN (64KB otherwise). Context switches carry `__sanitizer_start/finish_switch_fiber` annotations, and per-M `IsolateData` gets 8KB of padding. 100K+ goroutines may run out of memory because of shadow memory.
