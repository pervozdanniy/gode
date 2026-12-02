---
id: 16
title: "Unified model for supporting the three GC modes"
labels: [wayfinder:grilling]
parent: map
status: open
assignee:
blocked-by: [03, 13, 14, 15]
---

## Question

How does GODE support all three GC modes (Scavenger + Mark-Compact, Minor MS + Mark-Compact, sticky mark-bits): what is the common abstraction for per-M allocation and safepoints, what is specific to each mode, which mode is primary for reaching the speed goal, how `docs/per-m-minor-gc-plan.md` is reused or replaced, and how the mode is selected (build flag, runtime flag)?
