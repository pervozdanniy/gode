---
id: 05
title: "Gate: shapes and in-place mutation without a global lock on the hot path"
labels: [wayfinder:prototype]
parent: map
status: open
assignee:
blocked-by: [01, 04]
---

## Question

How do we make **engine-internal sharing** (shape transitions, deprecated-map migration, flatten/MakeThin, elements transitions) correct under **full sharing**, as fast and reliably as possible, without a global lock on the hot path? Compare on a prototype: per-M transition caches with a later merge, lock-free synchronization (CAS insertion into the transition array), fine-grained locks. Criterion: the workloads from benchmark 01 that add properties scale with N, and race-free user code does not crash.
