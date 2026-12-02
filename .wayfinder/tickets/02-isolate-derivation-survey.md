---
id: 02
title: "Which V8 paths derive the Isolate from r13 or read beyond IsolateData"
labels: [wayfinder:research]
parent: map
status: closed
assignee: pervozdanniy
blocked-by: []
---

## Question

List every path in V8 13.6 (x64) that, on an M-thread, obtains the **fake Isolate** or reads `Isolate` fields beyond `IsolateData`: CEntry/RUNTIME_FUNCTION, API callbacks (`FunctionCallbackInfo::GetIsolate`), builtins/Torque, the Deoptimizer, signal/trap handlers, and so on. For each model option — (a) a per-M Isolate-sized shadow object with IsolateData at the correct offset, (b) r13 → the real IsolateData plus per-thread fields via TLS or another register, (c) keep applying point patches — assess: what breaks, how many entry points, which headers are touched (ADR 0002), and the cost on the hot path.

## Resolution

Findings: [docs/gode/research/02-isolate-derivation-survey.md](../../docs/gode/research/02-isolate-derivation-survey.md), probe: `docs/gode/research/02-isolate-derivation-probe.js`.

- The fake Isolate comes from a single source, `IsolateFieldId::kIsolateAddress` (`lea [r13-128]`). On x64 it is lowered in only two places: `MacroAssembler::LoadAddress` and `MacroAssembler::Move(Register, ExternalReference)`. It reaches C++ through CEntry, the two API builtins (CallApiCallback/CallApiGetter), DeoptimizationEntry and ~35 direct C calls.
- `RUNTIME_FUNCTION` (624) is covered by the macro. The **331 C++ `BUILTIN()` functions are not**, and they cause most of the observed crashes (`e.stack`, ArrayBuffer, `toLocaleString`, `new Function`, `JSON.stringify`). CSA C calls add Date and `Math.random`.
- JIT code (TurboFan, Maglev, Sparkplug) addresses *every* external reference root-relatively, so on an M every reference outside IsolateData reads the wrong address. This comes from code analysis; it cannot be checked until the JIT works.
- Signal/trap handlers do not derive the Isolate from r13.
- Options: (a) as a copy is unworkable (`heap_` by value, `factory()==this`). (a′) alias mapping: 0 instructions on the hot path, pointer identity risk. (b) is a codegen rewrite (~130 sites plus every stack check and allocation), so it does not fit ADR 0002. (c) does not converge. (c′) one lowering point plus a `real_isolate_` field: 3–4 hooks, `lea`→`mov` only on C calls. (a′) and (c′) combine with a single `isolate-data.h` edit.
- Not attributed to the Isolate: crashes in generators, `Buffer.from` and stack overflow. Per-thread fields outside IsolateData (`current_deoptimizer_`, `regexp_stack_`, BM tables, `date_cache_`, RNG) stay shared in every variant.
