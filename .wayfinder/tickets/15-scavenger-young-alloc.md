---
id: 15
title: "How goroutines can allocate in the young generation under Scavenger"
labels: [wayfinder:research]
parent: map
status: open
assignee:
blocked-by: []
---

## Question

Why, under the standard Scavenger + Mark-Compact, do goroutines currently allocate straight into old space, and what is needed for them to allocate in the SemiSpace NewSpace: per-M LABs in the semispace, evacuation and updating of pointers on goroutine stacks (running and yielded), parallel Scavenger and the remembered set for writes from Ms, quarantined pages / object pinning (`scavenger_precise_object_pinning`). Estimate the cost and compare with Minor MS.
