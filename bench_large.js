// Benchmark: isolate large object allocation overhead
const {go} = require('goroutine');

const sab = new SharedArrayBuffer(4);
const counter = new Int32Array(sab);

// Only grow array (triggers LOS allocation for backing store)
function workLargeOnly() {
    const arr = [];
    for (let j = 0; j < 1_000_000; j++) {
        arr.push(j);
    }
    Atomics.add(counter, 0, 1);
}

// Only HeapNumber allocation, no array growth
function workHeapNumbers() {
    let sum = 0;
    const nums = [];
    // Pre-allocate array to avoid growth
    nums.length = 100;
    for (let j = 0; j < 1_000_000; j++) {
        sum += j * 1.1;  // forces HeapNumber
    }
    Atomics.add(counter, 0, 1);
    return sum;
}

const mode = process.argv[2] || 'goroutine-large';
const N = 50;

function runInline(work, label) {
    const start = performance.now();
    for (let i = 0; i < N; i++) work();
    console.log(`${label}: ${(performance.now() - start).toFixed(0)} ms`);
}

function runGoroutine(work, label) {
    Atomics.store(counter, 0, 0);
    const start = performance.now();
    for (let i = 0; i < N; i++) go(work);
    function waitAll() {
        if (Atomics.load(counter, 0) < N) {
            setTimeout(waitAll, 10);
        } else {
            console.log(`${label}: ${(performance.now() - start).toFixed(0)} ms`);
        }
    }
    setTimeout(waitAll, 50);
}

switch (mode) {
    case 'inline-large':     runInline(workLargeOnly,   'inline-large'); break;
    case 'inline-heap':      runInline(workHeapNumbers,  'inline-heap'); break;
    case 'goroutine-large':  runGoroutine(workLargeOnly, 'goroutine-large'); break;
    case 'goroutine-heap':   runGoroutine(workHeapNumbers,'goroutine-heap'); break;
}
