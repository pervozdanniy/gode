---
id: 08
title: "How TurboFan and Maglev read feedback, and how to merge it"
labels: [wayfinder:research]
parent: map
status: open
assignee:
blocked-by: []
---

## Question

How do TurboFan and Maglev in V8 13.6 read feedback (JSHeapBroker, serialization, concurrent compilation), what slot kinds exist, and what lattice of IC states (uninitialized → monomorphic → polymorphic → megamorphic) allows several per-M feedback vectors to be merged into the canonical one correctly. Which slots cannot be merged, or are dangerous to merge (allocation sites, call counts, closure feedback cells).
