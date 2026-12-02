---
id: 09
title: "Mechanics of merging per-M feedback"
labels: [wayfinder:grilling]
parent: map
status: open
assignee:
blocked-by: [03, 08]
---

## Question

Who merges **per-M feedback** into **canonical feedback**, and when (at which safepoint or idle period, on which thread); how is per-M feedback found without a C call on function entry; how is it freed; and how is the invariant "an M never writes to canonical feedback" kept from the very first bytecode?
