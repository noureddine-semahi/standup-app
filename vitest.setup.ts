import "@testing-library/jest-dom/vitest";

// Node 25+ ships an experimental built-in Web Storage whose `localStorage` /
// `sessionStorage` globals are UNDEFINED unless node is started with
// --localstorage-file. Those getters shadow jsdom's own storage, so every test
// that touches localStorage crashed with "Cannot read properties of undefined".
// Where the global isn't a usable Storage, install a small in-memory one. Older
// Node (and anything that already provides a working Storage) is left alone, and
// tests that vi.stubGlobal("localStorage", ...) keep working since this is a
// plain configurable, writable property.
function createMemoryStorage(): Storage {
  let data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data = new Map();
    },
    getItem(key: string) {
      return data.has(String(key)) ? (data.get(String(key)) as string) : null;
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key: string) {
      data.delete(String(key));
    },
    setItem(key: string, value: string) {
      data.set(String(key), String(value));
    },
  };
}

for (const name of ["localStorage", "sessionStorage"] as const) {
  let usable = false;
  try {
    usable = typeof globalThis[name]?.getItem === "function";
  } catch {
    usable = false;
  }
  if (!usable) {
    Object.defineProperty(globalThis, name, {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
  }
}
