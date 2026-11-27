export function readPreference<T extends string>(
  key: string,
  options: readonly T[],
  fallback: T,
): T {
  try {
    const value = localStorage.getItem("mdft-" + key);
    return options.find((option) => option === value) ?? fallback;
  } catch {
    return fallback;
  }
}

export function writePreference(key: string, value: string) {
  try {
    localStorage.setItem("mdft-" + key, value);
  } catch {
    // Preferences still work for the current session when storage is unavailable.
  }
}
