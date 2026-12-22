// A store in memory, with the few Redis commands that the functions use.
// It is for local work and for the tests (TC_MEMORY_STORE=1). It is never used
// on Vercel, where each function instance has its own memory.

export class MemoryStore {
  hashes = new Map();
  sets = new Map();
  values = new Map();

  #set(key) {
    if (!this.sets.has(key)) this.sets.set(key, new Set());
    return this.sets.get(key);
  }

  hincrby(key, field, by) {
    if (!this.hashes.has(key)) this.hashes.set(key, {});
    const hash = this.hashes.get(key);
    hash[field] = (hash[field] ?? 0) + by;
    return hash[field];
  }
  hgetall(key) {
    const hash = this.hashes.get(key);
    return hash ? { ...hash } : null;
  }
  expire() {
    return 1;
  }
  // A real HyperLogLog estimates. For a test an exact set is fine.
  pfadd(key, ...values) {
    const set = this.#set(key);
    const before = set.size;
    for (const v of values) set.add(v);
    return set.size > before ? 1 : 0;
  }
  pfcount(key) {
    return this.sets.get(key)?.size ?? 0;
  }
  sadd(key, ...members) {
    return this.pfadd(key, ...members);
  }
  scard(key) {
    return this.pfcount(key);
  }
  smembers(key) {
    return [...(this.sets.get(key) ?? [])];
  }
  set(key, value) {
    // Upstash stores JSON and gives back the parsed value. Do the same.
    this.values.set(key, JSON.stringify(value));
    return 'OK';
  }
  get(key) {
    const raw = this.values.get(key);
    return raw === undefined ? null : JSON.parse(raw);
  }

  pipeline() {
    const store = this;
    const queue = [];
    const pipe = { exec: async () => queue.map((run) => run()) };
    for (const name of ['hincrby', 'hgetall', 'expire', 'pfadd', 'pfcount', 'sadd', 'set']) {
      pipe[name] = (...args) => {
        queue.push(() => store[name](...args));
        return pipe;
      };
    }
    return pipe;
  }
}
