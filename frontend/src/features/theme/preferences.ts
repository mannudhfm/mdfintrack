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
export type ThemeChoice = "dark" | "light" | "system";
export function resolveTheme(theme: ThemeChoice) {
  return theme === "system"
    ? globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light"
    : theme;
}
