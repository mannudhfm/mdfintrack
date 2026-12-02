import { z } from "zod";
import { sessionBoundary, workspaceApi } from "@/app/api";
import { useAppStore } from "@/app/store";
import { routes } from "@/app/navigation";
export const strongPassword = z
  .string()
  .min(12, "Use at least 12 characters.")
  .max(128)
  .refine((value) => !value.includes("\0"), "Enter a valid password.");

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password.").max(128),
    password: strongPassword,
    confirmPassword: z.string().min(1, "Confirm your new password."),
  })
  .refine((form) => form.password === form.confirmPassword, {
    path: ["confirmPassword"],
    message: "The passwords must match.",
  });

export function validatedDestination(value: unknown) {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    /[\\\s]/.test(value) ||
    [...value].some((char) => char.charCodeAt(0) < 32)
  )
    return "/";
  const url = new URL(value, "https://internal.invalid");
  if (url.origin !== "https://internal.invalid") return "/";
  if (
    !routes.some(({ path }) => path === url.pathname) &&
    !/^\/(?:events|loans)\/[A-Za-z0-9_.:-]+$/.test(url.pathname) &&
    url.pathname !== "/settings/security"
  )
    return "/";
  return url.pathname + url.search + url.hash;
}

let channel: BroadcastChannel | undefined;
function sessionChannel() {
  if (typeof BroadcastChannel !== "undefined")
    channel ??= new BroadcastChannel("mdft-session-change");
  return channel;
}
export function observeSessionChanges(onChange: () => void) {
  const bus = sessionChannel();
  bus?.addEventListener("message", onChange);
  return () => bus?.removeEventListener("message", onChange);
}
export function useSessionBoundary() {
  const store = useAppStore();
  return (notify = true) => {
    store.dispatch(sessionBoundary(false));
    for (const operation of store.dispatch(
      workspaceApi.util.getRunningQueriesThunk(),
    ))
      operation.abort();
    for (const operation of store.dispatch(
      workspaceApi.util.getRunningMutationsThunk(),
    ))
      operation.abort();
    store.dispatch(workspaceApi.util.resetApiState());
    if (notify) sessionChannel()?.postMessage("session-changed");
  };
}
