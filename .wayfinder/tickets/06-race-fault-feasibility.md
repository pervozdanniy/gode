---
id: 06
title: "How to turn a SIGSEGV on an M-thread into a race fault"
labels: [wayfinder:research]
parent: map
status: open
assignee:
blocked-by: []
---

## Question

What is technically possible for intercepting fatal faults (SIGSEGV/SIGBUS) on M-threads and turning them into a **race fault**: sigaltstack and a handler on the M, compatibility with the V8 and Node trap handler (it also catches SIGSEGV), how to tell a fault caused by a user race from a runtime bug, how to leave the handler (stop the goroutine/M), what the main thread can still safely do after the fault (a JS handler, flush, exit), and how the JVM, Go and other runtimes do it.
