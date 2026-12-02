# 02: Which V8 paths derive the Isolate from r13 or read beyond IsolateData

Ticket: `.wayfinder/tickets/02-isolate-derivation-survey.md`. Feeds: "Choosing the Isolate model for M-threads" (03).
Source: V8 13.6 in `deps/v8` at commit `be7566f8129` (branch `gode`), x64 Linux. The build has no pointer compression and no sandbox. It has `V8_ENABLE_LEAPTIERING`, `V8_SHORT_BUILTIN_CALLS`, Maglev, TurboFan, Sparkplug and WebAssembly (from `out/Release/obj/tools/v8_gypfiles/v8_base_without_compiler.ninja`).
Probe: `docs/gode/research/02-isolate-derivation-probe.js`. It runs one operation per process inside a goroutine with `GOMAXPROCS=1 --jitless`.

## 1. How V8 produces the fake Isolate

- `Isolate` places `isolate_data_` at offset 0 (`static_assert(OFFSET_OF(Isolate, isolate_data_) == 0)`, `isolate.cc` `CheckIsolateLayout`). The root register holds `&isolate_data_ + kIsolateRootBias` (128) (`isolate-data.h:249-253`).
- `ExternalReference::isolate_address()` is `IsolateFieldId::kIsolateAddress`, and `IsolateData::GetOffset` maps it to `-kIsolateRootBias` (`external-reference.cc:286`, `isolate-data.h:376`). On x64 there are exactly two places that lower an `IsolateFieldId`, and both emit `leaq dst, [r13 + offset]`:
  - `MacroAssembler::LoadAddress` (`macro-assembler-x64.cc:126`), which `PushAddress` also uses;
  - `MacroAssembler::Move(Register, ExternalReference)` (`macro-assembler-x64.cc:2799`). The TurboFan/Turboshaft code generator lowers `Constant::kExternalReference` through it (`code-generator-x64.cc:8167`), and so do CSA `ExternalConstant`, Maglev and Sparkplug.
- The absolute form `isolate_address(isolate)` ends up with the same result. Its address equals `&isolate_data_`, which lies inside `root_register_addressable_region()` (`isolate.h:1273`, the region is `[&isolate_data_, sizeof(IsolateData))`). `IndirectLoadExternalReference` therefore turns it into a root-relative `lea` too (`macro-assembler-base.cc:84-98`). It has three users: `builtins-date-gen.cc:66` and `regexp-macro-assembler-x64.cc` (two).
- On an M, r13 points at the per-M copy, so `r13 - 128` is the **fake Isolate**: a `malloc`'d block holding `sizeof(IsolateData)` copied bytes and 8 KB of padding (`goroutine-thread-state.cc:81-98`).

Measured sizes, from a probe TU compiled with the flags of `isolate.cc`:

| | bytes |
|---|---|
| `sizeof(IsolateData)` | 61 424 |
| `sizeof(Isolate)` | 70 264 |
| Isolate fields after IsolateData (`heap_` first, `isolate.h:2565`) | 8 840 |
| per-M padding | 8 192 |
| `kBuiltinCount` | 2 384 |
| offsets: ThreadLocalTop 192, roots table 512, external reference table 9 632, builtin table 42 096 | |

The padding covers almost all of the real Isolate tail. Through the fake Isolate, a field beyond IsolateData therefore usually reads zeros or junk from the padding, which shows up as a NULL dereference. A field past 69 616 reads foreign heap memory. One example is `embedded_blob_code_` at `0x11058` = 69 720, in the `e.stack` crash below.

## 2. Inventory of entry points that receive the fake Isolate

### 2.1 C++ entry points called with an r13-derived `Isolate*`

| Path | Source of `Isolate*` | Number | Status today |
|---|---|---|---|
| `RUNTIME_FUNCTION` (via CEntry) | `Generate_CEntry` puts `ER::isolate_address()` in `kCArgRegs[2]` (`builtins-x64.cc:4400,4409,4484`) | 624 functions in `runtime/*.cc` | Fixed by the `arguments.h` macro (TLS load plus a branch per call) |
| **`BUILTIN()` C++ builtins** (also via CEntry) | the same CEntry | **331** in `builtins/*.cc` | **Not fixed.** The `BUILTIN_RCS`/`BUILTIN_NO_RCS` macros in `builtins-utils.h:105-145` are unpatched |
| API callbacks: `FunctionCallbackInfo::GetIsolate`, `PropertyCallbackInfo::GetIsolate` | `Generate_CallApiCallbackImpl` and `Generate_CallApiGetter` push `ER::isolate_address()` into the implicit args (`builtins-x64.cc:4758,4873`) | 2 builtins, reaching every Node binding | Not fixed. It works only while the binding touches nothing but `thread_local_top()` and `handle_scope_data()`, which dispatch through TLS no matter what `this` is |
| Deoptimizer: `Deoptimizer::New` and `ComputeOutputFrames` | `Generate_DeoptimizationEntry` (`builtins-x64.cc:4996,5000,5058`) | 3 | Not fixed. `New` writes `isolate->set_current_deoptimizer()` into the fake Isolate (`deoptimizer.cc:277`) |
| C calls from CSA/Torque builtins | `ExternalConstant(ER::isolate_address())` | 27 sites (`code-stub-assembler.cc` ×10, regexp ×4, collections ×3, internal ×2, code-assembler ×2, string, microtask, array-join, date, …) | Not fixed. Targets: `refill_math_random`, `get_date_field`, `raw_hash_from_forward_table`, `compute_integer_hash`, `try_string_to_index_or_lookup_existing`, `name_dictionary_lookup_forwarded_string`, `get_or_create_hash_raw`, `jsreceiver_create_identity_hash`, `search_string_raw`, `jsarray_array_join_concat_to_sequential_string`, `smi_lexicographic_compare`, `call_enqueue_microtask`, `gsab_byte_length`, `ephemeron_key_write_barrier`, regexp result vectors and `re_*`, `debug_break_at_entry`, `debug_get_coverage_info`, central stack switching |
| C calls from x64 masm builtins and JIT | `ER::isolate_address()` | `delete_handle_scope_extensions` (`macro-assembler-x64.cc:4937`), Maglev (`maglev-ir.cc:6245`), Turboshaft (`machine-lowering-reducer-inl.h:3163`, fast API calls ×3, growable stacks), wasm (×6) | Not fixed. Mostly JIT and wasm, so jitless runs do not reach them |
| Regexp interpreter, `String::WriteUtf8(V2)`, `BackingStore::Allocate` | callers above | 4 | Point patches (`v8_goroutine_real_isolate`) |

**Signal and trap handlers.** Node's `TrapWebAssemblyOrContinue` (`src/node.cc:422`) calls only `trap_handler::TryHandleSignal`. The profiler (`libsampler/sampler.cc`) gets the Isolate through `Isolate::TryGetCurrent()`, which is TLS `g_current_isolate_` and real on an M. Neither path derives the Isolate from r13. This contradicts the comment in `goroutine-thread-state.cc:82`: the 8 KB padding is not there for the signal handlers. It absorbs reads made through the fake Isolate.

**C++ code that reconstructs an Isolate from root.** `Isolate::FromRootAddress` is declared but has no callers.

### 2.2 Generated code that reads Isolate fields beyond IsolateData (JIT only)

`AssemblerOptions::Default` sets `enable_root_relative_access = !serializer && !generating_embedded_builtin` (`assembler.cc:59`). For all JIT code, `MacroAssembler::LoadAddress`/`ExternalReferenceAsOperand` and the Turboshaft instruction selector (`instruction-selector.cc:544-547`, `instruction-selector-x64.cc:776-783`) address **any** external reference as `[r13 + (addr - main_isolate_root)]` whenever the delta fits in int32. On an M that resolves to `per_M_base + delta`, which is a wrong address for every target outside IsolateData. Affected references from `EXTERNAL_REFERENCE_LIST_WITH_ISOLATE` (`external-reference.h:27-78`) include `allocation_sites_list_address` (Heap inside Isolate), `promise_hook_flags_address`, `promise_hook_address`, `async_event_delegate_address`, `stress_deopt_count`, `force_slow_path`, `date_cache_stamp`, `handle_scope_implementer_address`, `thread_in_wasm_flag_address_address`, `debug_*` and `runtime_function_table_address`. Some C/C++ globals, such as `v8_flags`, may also land within ±2 GB.
Embedded builtins are unaffected. In them, references outside IsolateData go through the external reference table (absolute, real addresses).
All of this follows from the code; it **cannot be checked empirically yet**, because goroutines currently run only with `--jitless`.

### 2.3 Per-thread state that lives outside IsolateData

Every model inherits this state, because it is shared even through the real Isolate: `current_deoptimizer_` and `deoptimizer_lazy_throw_` (the deopt handoff between two C calls), `regexp_stack_`, the scratch arrays `bad_char_shift_table_`/`good_suffix_shift_table_` (`isolate.h:505-509`, which `StringSearch` writes), `date_cache_`, `random_number_generator_`/`fuzzer_rng_`, `entry_stack_`, `compilation_cache_`, `next_optimization_id_`, `handle_scope_implementer_` (already patched) and `thread_manager_`. Through the fake Isolate, some of these accidentally become "per-M", because they land in the padding (BM tables), and others become garbage. Their full list and treatment belong to "Inventory of locks and shared mutable Isolate state on hot paths" (11).

## 3. Empirical results (`GOMAXPROCS=1 --jitless`, 5 runs each)

Passing: loops, `Map`/`Set`/`WeakMap` with object, string and number keys, `indexOf`, `join`, `sort`, RegExp `exec`/`replace`, dynamic keys, internalized lookup, `new Uint8Array(16)`, BigInt, `Date` parse, `split`, Symbol, Proxy, deep recursion, Promise creation, private fields, cons-string flattening, `Number#toString`, `Function#toString`, `eval`.

| Case | Result | Top of the stack | Mechanism |
|---|---|---|---|
| `new Error().stack` | SIGSEGV 5/5 | `Isolate::embedded_blob_code` ← `GcSafeLookupCodeAndOffset` ← `CaptureSimpleStackTrace` ← `Builtin_ErrorConstructor` | BUILTIN, fake Isolate (read at +0x11058) |
| `new ArrayBuffer(1024)` | SIGSEGV 5/5 | `ConstructBuffer` ← `Builtin_ArrayBufferConstructor` | BUILTIN, fake Isolate |
| `(1.5).toLocaleString()` | SIGSEGV 5/5 | `Isolate::CountUsage` ← `Builtin_NumberPrototypeToLocaleString` | BUILTIN, fake Isolate (`call *0x10f80(%rbx)`) |
| `new Function(...)` | V8_Fatal 5/5 | `HeapAllocator::AllocateRawWithRetryOrFailSlowPath` ← `Factory::NewRawOneByteString` ← `Builtin_FunctionConstructor` | BUILTIN, fake Isolate → `factory()`/`heap()` in the padding |
| `JSON.stringify` | SIGSEGV 1/6 | `LocalHeap::AddGCEpilogueCallback(rdi=8)` ← `JsonStringify` ← `Builtin_JsonStringify` | BUILTIN, fake `main_thread_local_heap()` |
| `new Date().getFullYear()` | SIGSEGV 5/5 | `JSDate::DoGetField` ← `Builtins_DatePrototypeGetFullYear` | CSA C call with `isolate_address(isolate())` → `date_cache()` |
| `Math.random()` | SIGSEGV 1/6 (0/4 under gdb) | — | CSA C call `RefillCache(fake)` → `random_number_generator()` (`math-random.cc:51`), reached only on first seeding |
| `Buffer.from('abc')` | SIGSEGV 5/5 | `Builtins_CreateTypedArray` (bad object in `rbx`) | **Not attributed.** `new Uint8Array(16)` passes |
| generator `for…of` | SIGSEGV 5/5 | `Builtins_SwitchOnGeneratorStateHandler` (garbage generator object from the register file) | **Not attributed** to the Isolate |
| stack overflow | SIGSEGV 5/5 | `Isolate::StackOverflow` ← `Runtime_ThrowStackOverflow` (real Isolate) | **Not attributed.** The Isolate here is already real |

Conclusion from the table: the C++ `BUILTIN()` path and CSA C calls cause most of today's crashes from the AGENTS.md "not yet supported" list (`e.stack`, Buffer, TypedArray/ArrayBuffer, `util.inspect`). Three crashes have a different cause and need a debug or ASAN build.

## 4. Assessment of the model options

(a) "A per-M Isolate-sized shadow object with IsolateData at the correct offset" can mean either a copy or an alias. They behave differently, so they are listed separately.

| | (a) shadow copy (memcpy of the whole Isolate) | (a′) alias view: private IsolateData pages, the rest of the Isolate mapped onto the same physical pages | (b) r13 → real IsolateData, per-thread fields through TLS or another register | (c) point patches, today's approach | (c′) a single lowering point: `kIsolateAddress` → `movq dst, [r13 + real_isolate_offset]` |
|---|---|---|---|---|---|
| What breaks | Everything beyond IsolateData is a stale copy. `heap_` is embedded by value (`isolate.h:2565`), and `factory()` is `this` (`isolate.h:1551`), so allocations and counters go to the copy. Unworkable | Pointer identity: alias ≠ real for `Isolate*` and `Heap*`. Node keys `PerIsolatePlatformData` by `Isolate*`, and there are `DCHECK_EQ(isolate, …)` checks. Per-thread fields from §2.3 stay shared | Every per-thread field access in builtins and JIT must change. Embedded builtins are generated by mksnapshot before the binary's initial-exec TLS offset is known. x64 has no spare register (r13 is root; r14 is free only because pointer compression is off), so taking one means a rewrite of the register configuration in all tiers | 331 BUILTINs, 2 API builtins, 3 deopt sites, ~35 C calls, JIT root-relative accesses. Any new path is one more crash | Not covered: JIT root-relative references (§2.2), which need one more hook (`enable_root_relative_access = false`, or a range check limited to IsolateData), and the per-thread fields from §2.3 |
| Entry points | — | `Isolate::Allocate` (`isolate.cc:4131`, `AlignedAlloc`) → memfd mapping, page-aligned end of IsolateData, per-M `mmap` alias. API builtins push the real Isolate (2) | ~130 sites that touch per-thread fields (TLT, HandleScopeData, StackGuard, LAB, fast C call, etc.) across x64 builtins, macro-assembler, CSA, Maglev and Turboshaft, plus all inline allocations and stack checks | ≥370 places, an open set | 2 functions in `macro-assembler-x64.cc` (+1 for the absolute form in `IndirectLoadExternalReference`), plus one hook in `assembler.cc` for JIT. The patches in `arguments.h`, `api.cc` WriteUtf8, `backing-store.cc` and `regexp-interpreter.cc` become unnecessary |
| Headers (ADR 0002) | `isolate.h` | `isolate-data.h` (padding so IsolateData ends on a page boundary). Optionally move the per-thread prefix onto page 0 so the roots, builtin and external reference tables become shared live, which removes the "roots_table_ is a copy" invariant and the `is_marking` sync | Many: `isolate-data.h`, `macro-assembler-x64.h`, register config | Every patch can touch a header (`arguments.h` is already touched) | `isolate-data.h`: one `real_isolate_` field (main: itself; M: the real one). Editing `arguments.h` to drop the macro is optional |
| Hot-path cost | — | 0 instructions. One-time cost: a ~70 KB mapping and ~18 extra pages in the TLB per M | +1 load (TLS or indirection) at each of the most frequent operations: function-entry stack checks, inline allocation, CEntry, handle scopes | +TLS load and branch on every runtime call (already there) | `lea` → `mov` from L1 (~+4 cycles latency) only where the Isolate is passed to C (CEntry, API calls, C calls). In JIT code, references outside IsolateData become `movabs`+load instead of `[r13+disp32]`, mostly off the CPU-heavy path (allocation sites, promise hooks, debug); the main thread pays this too, because the code is shared |
| Fits ADR 0002 | — | Yes: a hook in `Isolate::Allocate` plus a `goroutine-isolate-alias.cc` | No: a rewrite of the codegen subsystem | Yes in form, but it does not converge | Yes: 3–4 thin hooks |

Observations for the "Choosing the Isolate model" grilling:
- (a′) and (c′) do not exclude each other. (c′) removes the fake Isolate where it escapes into C++. (a′) also makes JIT root-relative accesses correct and, in its extended form, removes the copying of the roots and tables. The combination costs one `isolate-data.h` edit (`real_isolate_` plus page alignment), which fits a single header batch.
- None of the options solves §2.3. The deoptimizer handoff (`current_deoptimizer_`) needs a per-M slot in every variant, and that is "What deoptimization needs for optimized code to run on an M" (10).
- The crashes in generators, `Buffer.from` and stack overflow are not attributed to the Isolate model. Localizing them belongs to the stress suite ("Benchmark and stress suite with baseline numbers", 01).
