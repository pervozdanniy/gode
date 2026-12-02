---
id: 13
title: "How sticky mark-bits mode works in V8 13.6 and what it means for goroutines"
labels: [wayfinder:research]
parent: map
status: open
assignee:
blocked-by: []
---

## Question

How does sticky mark-bits mode work in V8 13.6 (`v8_enable_sticky_mark_bits`, BUILD.gn:476; the flag is read-only, implies `minor_ms` and disables compaction, flag-definitions.h:3071–3075): where the young generation lives (no separate NewSpace?), how the main thread and background LocalHeaps allocate, how the write barrier and remembered set work, how promotion happens. What of this simplifies or complicates goroutines: per-M LABs, no evacuation (pointers on goroutine stacks do not move), synchronization with shared objects. How to enable it in the Node build: `tools/v8_gypfiles` has no such flag, so the `V8_ENABLE_STICKY_MARK_BITS` define is needed, along with a check of compatible options (for example `v8_enable_black_allocated_pages`).
