// Usage: node --jitless probe.js <case>
// Runs one operation inside a goroutine; prints OK / JS_THROW / TIMEOUT.
const { go } = require('goroutine');
const cases = {
  baseline:      () => { let s = 0; for (let i = 0; i < 1e5; i++) s += i; return s; },
  math_random:   () => { let s = 0; for (let i = 0; i < 200; i++) s += Math.random(); return s; },
  map_obj_key:   () => { const m = new Map(); for (let i = 0; i < 100; i++) m.set({i}, i); return m.size; },
  set_obj_key:   () => { const m = new Set(); for (let i = 0; i < 100; i++) m.add({i}); return m.size; },
  weakmap:       () => { const m = new WeakMap(); const k = []; for (let i = 0; i < 100; i++) { const o = {i}; k.push(o); m.set(o, i); } return m.get(k[5]); },
  map_str_key:   () => { const m = new Map(); for (let i = 0; i < 1000; i++) m.set('k' + i, i); return m.get('k5'); },
  map_num_key:   () => { const m = new Map(); for (let i = 0; i < 1000; i++) m.set(i * 1.5, i); return m.size; },
  str_indexof:   () => { const s = 'ab'.repeat(5000) + 'needle_here'; return s.indexOf('needle_here'); },
  array_join:    () => { const a = []; for (let i = 0; i < 1000; i++) a.push('x' + i); return a.join(',').length; },
  sort_default:  () => { const a = []; for (let i = 0; i < 500; i++) a.push((i * 7919) % 1000); a.sort(); return a[0]; },
  array_sort_cmp: () => { const a = []; for (let i = 0; i < 500; i++) a.push((i * 7919) % 1000); a.sort((x, y) => x - y); return a[0]; },
  regexp_exec:   () => { const r = /(\d+)-(\w+)/g; let n = 0; const s = '12-ab 34-cd 56-ef'.repeat(50); while (r.exec(s)) n++; return n; },
  str_replace:   () => 'hello world'.repeat(100).replace(/o/g, '0').length,
  dyn_keys:      () => { const o = {}; for (let i = 0; i < 2000; i++) o['p' + i] = i; return Object.keys(o).length; },
  intern_lookup: () => { const o = {abc: 1}; let k = 'a'; k += 'bc'; return o[k]; },
  json:          () => JSON.parse(JSON.stringify({a: [1, 2, {b: 'c'}]})).a.length,
  error_new:     () => { try { null.x; } catch (e) { return e.message.length; } },
  error_stack:   () => new Error('x').stack.length,
  typed_array:   () => new Uint8Array(16).length,
  array_buffer:  () => new ArrayBuffer(1024).byteLength,
  buffer:        () => Buffer.from('abc').length,
  bigint:        () => String(2n ** 200n).length,
  date_now:      () => new Date().getFullYear(),
  date_parse:    () => new Date('2024-01-02T03:04:05Z').getUTCHours(),
  intl_number:   () => (1234567.891).toLocaleString('en-US').length,
  string_split:  () => 'a,b,c,d'.repeat(100).split(',').length,
  symbol_desc:   () => Symbol('x').toString().length,
  proxy:         () => new Proxy({}, { get: () => 1 }).foo,
  generator:     () => { function* g() { yield 1; yield 2; } let s = 0; for (const v of g()) s += v; return s; },
  closure_deep:  () => { const f = (n) => n === 0 ? 0 : 1 + f(n - 1); return f(500); },
  stack_overflow:() => { const f = () => f(); try { f(); } catch (e) { return e instanceof RangeError; } },
  promise:       () => { Promise.resolve(1).then(() => {}); return 1; },
  class_private: () => { class A { #x = 1; get x() { return this.#x; } } return new A().x; },
  cons_flatten:  () => { let s = ''; for (let i = 0; i < 1000; i++) s += i; return s.charCodeAt(500); },
  number_tostr:  () => { let s = 0; for (let i = 0; i < 500; i++) s += (i * 1.1).toString().length; return s; },
  func_tostring: () => (function foo() { return 1; }).toString().length,
  eval_code:     () => eval('1+2'),
  new_function:  () => new Function('a', 'return a+1')(1),
};
const name = process.argv[2];
if (name === '--list') { console.log(Object.keys(cases).join(' ')); process.exit(0); }
const sab = new SharedArrayBuffer(8); const flag = new Int32Array(sab);
go(() => {
  try { cases[name](); Atomics.store(flag, 1, 1); }
  catch (e) { Atomics.store(flag, 1, 2); console.log('THROW ' + e.name + ': ' + e.message); }
  Atomics.store(flag, 0, 1);
});
const t0 = Date.now();
(function wait() {
  if (Atomics.load(flag, 0)) { console.log(Atomics.load(flag, 1) === 1 ? 'OK' : 'JS_THROW'); return; }
  if (Date.now() - t0 > 15000) { console.log('TIMEOUT'); process.exit(3); }
  setTimeout(wait, 20);
})();
