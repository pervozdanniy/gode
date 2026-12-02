---
id: 12
title: "How user functions get bytecode without a global lock"
labels: [wayfinder:grilling]
parent: map
status: open
assignee:
blocked-by: [03]
---

## Question

How do user functions get bytecode on M-threads without a global lock and without racing the main thread: fixed pre-compilation (today `deep_compile` compiles the wrapper from `lib/internal/goroutine.js`, not the script of `fn`), lazy compilation on the M with safepoint-aware synchronization, delegating compilation to the main thread or a background thread — and what to do about `eval`/`new Function` inside goroutines?
