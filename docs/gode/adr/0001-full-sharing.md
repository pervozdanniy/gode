# Full sharing of JS data between goroutines

Every JS object is shared between goroutines and the main thread, as in Go. We chose this over an "explicitly shared only" model (V8 shared structs, ownership transfer) because even `const a = {}` writes into the shared shape tree, so goroutines cannot be isolated without making shapes thread-local. The engine must stay safe under full sharing. Explicitly shared objects may come back later as an opt-in optimization, not as the base model.
