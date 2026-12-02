---
id: 04
title: "How V8 13.6 handles concurrent shape transitions and in-place object mutation"
labels: [wayfinder:research]
parent: map
status: open
assignee:
blocked-by: []
---

## Question

How does V8 13.6 synchronize the shape transition tree (TransitionsAccessor, `full_transition_array_access`, `map_updater_access`) for background threads; how do shared maps of shared structs and the string forwarding table / shared string table (`MakeThin`, `Flatten`) work. Build a catalog of operations reachable from the interpreter and the JIT that mutate a shared object or shape in place (adding a property, deprecated-map migration, elements kind transitions, dictionary mode, flatten, internalize), stating what synchronization exists today. Separately: precedents for per-thread transition caches with a later merge, and for lock-free insertion into transition arrays.
