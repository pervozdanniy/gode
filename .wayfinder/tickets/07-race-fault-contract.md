---
id: 07
title: "The race fault contract"
labels: [wayfinder:grilling]
parent: map
status: open
assignee:
blocked-by: [06]
---

## Question

What is the user-facing contract of a **race fault**: which event is raised (`uncaughtException` or a new one), on which thread the handler runs, what happens to the other goroutines and M-threads, what the handler is allowed to do, and how the process ends?
