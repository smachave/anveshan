import '@testing-library/jest-dom/vitest'

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

if (!('ResizeObserver' in globalThis)) {
  globalThis.ResizeObserver =
    ResizeObserverMock as unknown as typeof ResizeObserver
}

// Node 26 exposes an experimental `localStorage` global that is undefined
// without `--localstorage-file`, which can shadow jsdom's implementation.
if (typeof window !== 'undefined') {
  let available = false
  try {
    available = Boolean(window.localStorage)
  } catch {
    available = false
  }
  if (!available) {
    const store = new Map<string, string>()
    const localStorageMock: Storage = {
      get length() {
        return store.size
      },
      clear: () => store.clear(),
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      removeItem: (key: string) => {
        store.delete(key)
      },
      setItem: (key: string, value: string) => {
        store.set(key, String(value))
      },
    }
    Object.defineProperty(window, 'localStorage', {
      value: localStorageMock,
      configurable: true,
    })
  }
}
