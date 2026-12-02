---
id: 14
title: "What memory synchronization problems Minor MS has with shared objects"
labels: [wayfinder:research]
parent: map
status: open
assignee:
blocked-by: []
---

## Question

Which guarantees break in the current Minor MS + Mark-Compact mode when M-threads and the main thread concurrently write references to young objects into shared objects: the write barrier and remembered set (OLD_TO_NEW) from several threads, visibility of writes before a safepoint, promotion when a goroutine is suspended, objects in another thread's LAB, conservative stack scanning (the `FilterNormalObject` patch). Which of these are real bugs in the `gode` branch code, and which are risks. Use the stress suite if ticket 01 is closed.
