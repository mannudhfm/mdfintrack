import { useSyncExternalStore } from "react";
import { useAppSelector } from "@/app/store";
import { resolveTheme } from "./preferences";

function subscribe(update: () => void) {
  const media = globalThis.matchMedia?.("(prefers-color-scheme: dark)");
  media?.addEventListener("change", update);
  return () => media?.removeEventListener("change", update);
}
const systemTheme = () => resolveTheme("system");
export function useTheme() {
  const choice = useAppSelector((state) => state.workspace.theme);
  const system = useSyncExternalStore(subscribe, systemTheme);
  return choice === "system" ? system : choice;
}
