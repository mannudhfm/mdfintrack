import {
  apiError,
  csrfReceived,
  sessionBoundary,
  workspaceApi,
} from "@/app/api";
import type { useAppStore } from "@/app/store";
import type { StatementSpec } from "./statement-fixtures";
import type { SavedPdfSummary } from "./saved-pdf-contract";
import type { PdfJobStatus } from "./upload-contract";

type Store = ReturnType<typeof useAppStore>;
const root = "/api/v1/";

async function pdfRequest<T>(store: Store, path: string, options: RequestInit) {
  const original = store.getState().security;
  if (original.expired) throw new Error("Sign in again to continue.");
  const current = () => {
    if (store.getState().security.epoch !== original.epoch)
      throw new Error("Your session changed. Upload the statement again.");
  };
  const signal = options.signal
    ? AbortSignal.any([options.signal, AbortSignal.timeout(20_000)])
    : AbortSignal.timeout(20_000);
  const request = (url: string, init: RequestInit) =>
    fetch(root + url, {
      ...init,
      signal,
      credentials: "same-origin",
      cache: "no-store",
    });
  const parseError = async (response: Response) =>
    apiError({
      status: response.status,
      data: await response.json().catch(() => undefined),
    });
  async function bootstrap() {
    const response = await request("auth/csrf", {});
    if (!response.ok) throw new Error((await parseError(response)).message);
    const { csrfToken } = (await response.json()) as { csrfToken?: string };
    current();
    if (!csrfToken) throw new Error("Could not secure this request.");
    store.dispatch(csrfReceived(csrfToken));
    return csrfToken;
  }
  async function send(csrf?: string) {
    const headers = new Headers(options.headers);
    if (csrf) headers.set("X-CSRF-Token", csrf);
    current();
    return request(path, { ...options, headers });
  }
  const write = options.method && options.method !== "GET";
  let response = await send(
    write ? original.csrf || (await bootstrap()) : undefined,
  );
  let issue = response.ok ? undefined : await parseError(response);
  if (write && issue?.code === "CSRF") {
    response = await send(await bootstrap());
    issue = response.ok ? undefined : await parseError(response);
  }
  current();
  if (issue?.code === "AUTH_REQUIRED" && original.authenticated) {
    store.dispatch(sessionBoundary(true));
    store.dispatch(workspaceApi.util.resetApiState());
  }
  if (issue) throw new Error(issue.message);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

export function uploadPdf(
  store: Store,
  file: File,
  spec: StatementSpec,
  signal: AbortSignal,
  draftId?: string,
) {
  const { accountId, institution, period, type } = spec;
  const query = new URLSearchParams({ accountId, institution, period, type });
  if (draftId) query.set("draftId", draftId);
  return pdfRequest<PdfJobStatus & { savedDraft?: SavedPdfSummary }>(
    store,
    "imports/pdf?" + query,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        ...(draftId && { "X-Statement-Name": encodeURIComponent(file.name) }),
      },
      body: file,
      signal,
    },
  );
}

export function pdfStatus(store: Store, id: string, signal: AbortSignal) {
  return pdfRequest<PdfJobStatus>(store, "imports/pdf/" + id, { signal });
}

export function unlockPdf(
  store: Store,
  id: string,
  password: string,
  signal: AbortSignal,
) {
  return pdfRequest<PdfJobStatus>(store, "imports/pdf/" + id + "/password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
    signal,
  });
}

export function cancelPdf(store: Store, id: string) {
  return pdfRequest<void>(store, "imports/pdf/" + id, {
    method: "DELETE",
  }).catch(() => {});
}
