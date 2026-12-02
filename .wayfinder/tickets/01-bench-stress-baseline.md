---
id: 01
title: "Benchmark and stress suite with baseline numbers"
labels: [wayfinder:task]
parent: map
status: open
assignee:
blocked-by: []
---

## Question

Build a benchmark suite and a stress runner, and record baseline numbers. Workloads: split `test_go.js` into narrow ones: array `push`/indexing, dynamic keys ``obj[`prop_${j}`]``, repeated writes to one field, `Map.set` through a closure, a class with `Object.assign`, pure computation; the suite may be extended. Each workload runs as goroutines (GOMAXPROCS=N) against N worker_threads, both with JIT, N ∈ {1,2,4,8}; measure steady-state time, with startup as a separate metric. Stress runner: repeated runs at P=2/4/8 in Release and ASAN, crash rate per workload. Deliverable: where the scripts live, the commands to run them, and a table of numbers (goroutines in `--jitless`, worker_threads with JIT).
