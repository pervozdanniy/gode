// Apples-to-apples: goroutine vs worker_threads vs inline
// Same workload: arr.push(sum) x 1M, 50 iterations
const {isMainThread, workerData} = require('worker_threads');
const isChild = !isMainThread && workerData && workerData.isChild;
const mode = isChild ? '_child' : (process.argv[2] || 'goroutine');

const N = 50;
const sab = new SharedArrayBuffer(4);
const counter = new Int32Array(sab);

function work() {
    const arr = [];
    let sum = 0;
    for (let j = 0; j < 1_000_000; j++) {
        sum += j * 10;
        arr.push(sum);
    }
    Atomics.add(counter, 0, 1);
}

if (mode === 'inline') {
    const start = performance.now();
    for (let i = 0; i < N; i++) work();
    console.log(`inline: ${(performance.now() - start).toFixed(0)} ms`);

} else if (mode === 'goroutine') {
    const {go} = require('goroutine');
    Atomics.store(counter, 0, 0);
    const start = performance.now();
    for (let i = 0; i < N; i++) go(work);
    (function wait() {
        if (Atomics.load(counter, 0) < N) setTimeout(wait, 10);
        else console.log(`goroutine: ${(performance.now() - start).toFixed(0)} ms`);
    })();

} else if (mode === 'worker') {
    const {Worker} = require('worker_threads');
    Atomics.store(counter, 0, 0);
    const start = performance.now();
    const w = new Worker(__filename, {
        workerData: {sab, isChild: true},
    });
    w.on('exit', () => {
        console.log(`worker: ${(performance.now() - start).toFixed(0)} ms`);
    });

} else if (mode === '_child') {
    const c = new Int32Array(workerData.sab);
    for (let i = 0; i < N; i++) {
        const arr = [];
        let sum = 0;
        for (let j = 0; j < 1_000_000; j++) {
            sum += j * 10;
            arr.push(sum);
        }
        Atomics.add(c, 0, 1);
    }
}
