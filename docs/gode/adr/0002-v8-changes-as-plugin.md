# V8 changes shaped as a plugin, not a refactor

How large the V8 patches get is not limited. Their form is: goroutine support must hook into V8 as an add-on option (our own `goroutine-*` files plus entry points), not as a rewrite of V8 subsystems. Header changes cost hours of rebuild, so we batch them and pre-place the entry points that future work will need, instead of touching headers one change at a time. This replaces the earlier "minimize V8 changes, never touch headers" rule in AGENTS.md.
