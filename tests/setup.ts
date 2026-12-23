import 'fake-indexeddb/auto';

class MemoryStorage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, String(v));
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  clear() {
    this.map.clear();
  }
}

// Node has its own localStorage behind a flag; tests always get a fresh in-memory one.
Object.defineProperty(globalThis, 'localStorage', { value: new MemoryStorage(), configurable: true });
