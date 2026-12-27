export function storedBool(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw === 'true') {
      return true
    }
    if (raw === 'false') {
      return false
    }
  } catch {
    // Ignore storage failures and use the fallback.
  }
  return fallback
}

export function storeBool(key: string, value: boolean): void {
  try {
    window.localStorage.setItem(key, String(value))
  } catch {
    // Ignore storage failures; the in-memory state still works.
  }
}
