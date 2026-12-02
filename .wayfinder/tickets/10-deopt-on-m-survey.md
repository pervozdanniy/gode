---
id: 10
title: "What deoptimization needs for optimized code to run on an M"
labels: [wayfinder:research]
parent: map
status: open
assignee:
blocked-by: []
---

## Question

What do the Deoptimizer (eager and lazy), `DeoptimizeMarkedCode`, DependentCode invalidation and OSR in V8 13.6 require so that optimized code (Sparkplug, Maglev, TurboFan) runs safely on M-threads: walking goroutine stacks (running and yielded) during lazy deopt, per-thread deoptimizer state, the race between invalidating code and executing it on another thread. How the requirements differ between JIT tiers.
