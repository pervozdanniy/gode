# GODE

GODE is a Node.js fork in which JavaScript runs in parallel as lightweight goroutines over shared memory inside a single Isolate.

## Execution

**Goroutine**:
A lightweight unit of JS execution with its own stack, multiplexed onto **M**s by the scheduler.
_Avoid_: coroutine, green thread, fiber (until the Phase 7 rename)

**M**:
An OS thread that executes **Goroutines** and owns its own run queue and per-thread V8 state.
_Avoid_: P, processor, worker (a separate scheduling entity "P" does not exist in GODE)

**Main thread**:
The Node.js event-loop thread. It runs ordinary JS, drives GC, and never executes **Goroutines**.

**Isolate view**:
The memory through which generated code on an **M** reaches the Isolate. The per-thread part is private to the **M**; everything else is the same memory as the Isolate itself. It never appears in C++ as an `Isolate*`.
_Avoid_: shadow isolate, per-M Isolate copy

**Fake Isolate**:
A defect: an `Isolate*` on an **M** that is derived from the root register and does not point at the real Isolate, so fields outside the per-thread part read garbage. The Isolate model rules it out.

## Data

**Shape**:
The V8 hidden class (`Map`) that describes an object's layout.
_Avoid_: Map (collides with the JS `Map`), hidden class

**Full sharing**:
The data model in which every JS object is reachable and mutable from any **Goroutine** and from the **Main thread**, with no ownership or transfer step.
_Avoid_: shared memory (ambiguous with SharedArrayBuffer)

**User race**:
Unsynchronized concurrent access to the same JS object by user code. Its results are the user's responsibility.

**Engine-internal sharing**:
Shared V8 state that race-free user code still touches concurrently, such as the **Shape** transition tree or in-place string mutations. GODE must keep it correct.

**Race fault**:
A fatal fault caused by a **User race** that is delivered to JS as an event allowing graceful shutdown, instead of crashing the process.
_Avoid_: DataRaceError, segfault

## Feedback

**Per-M feedback**:
A thread-private copy of a function's feedback vector that only one **M** writes.

**Canonical feedback**:
The function's feedback vector that the optimizing compiler reads. **Per-M feedback** is merged into it.
