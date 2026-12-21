import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import {
  createApi,
  fetchBaseQuery,
  type BaseQueryFn,
  type FetchArgs,
  type FetchBaseQueryError,
} from "@reduxjs/toolkit/query/react";
import { z } from "zod";

export type ApiEnvelope<T> = { data: T; revision: number };
export type Workspace = {
  id: string;
  name: string;
  currency: string;
  timezone: string;
};
export type RemoteRequest = {
  url: string;
  method: "POST" | "PATCH" | "DELETE";
  body?: unknown;
};
export type Receipt = {
  revision: number;
  message: string;
  id?: string;
  posted?: number;
  excluded?: number;
  duplicates?: number;
};

const sessionSchema = z.object({
  user: z.object({
    id: z.uuid(),
    workspaceId: z.uuid(),
    name: z.string(),
    email: z.email(),
  }),
});
export type Session = z.infer<typeof sessionSchema>;
const authReceipt = sessionSchema.extend({ csrfToken: z.string() });
type Login = { email: string; password: string };
type Register = Login & { name: string; confirmPassword: string };
type Password = {
  currentPassword: string;
  password: string;
  confirmPassword: string;
};
export type ActiveSession = {
  id: string;
  current: boolean;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  idle_expires_at: string;
};

const initialSecurity = {
  epoch: 0,
  authenticated: false,
  expired: false,
  csrf: "",
};
const security = createSlice({
  name: "security",
  initialState: initialSecurity,
  reducers: {
    csrfReceived(state, action: PayloadAction<string>) {
      state.csrf = action.payload;
    },
    sessionSeen(state) {
      state.authenticated = true;
      state.expired = false;
    },
    sessionBoundary(state, action: PayloadAction<boolean>) {
      return {
        ...initialSecurity,
        epoch: state.epoch + 1,
        expired: action.payload,
      };
    },
  },
});
export const securityReducer = security.reducer;
export const { sessionBoundary, csrfReceived } = security.actions;

const details = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string().optional(),
  }),
});
const token = z.object({ csrfToken: z.string().min(1) });
export function apiError(error: unknown) {
  const value = error as FetchBaseQueryError | undefined;
  const status =
    value?.status === "PARSING_ERROR" && value.originalStatus === 401
      ? 401
      : value?.status;
  const body = details.safeParse(
    value && "data" in value ? value.data : undefined,
  );
  return {
    status,
    code: body.success
      ? body.data.error.code
      : status === 401
        ? "AUTH_REQUIRED"
        : undefined,
    message:
      status === "FETCH_ERROR" ||
      status === "TIMEOUT_ERROR" ||
      status === "PARSING_ERROR" ||
      (typeof status === "number" && status >= 500 && !body.success)
        ? "Could not reach MD FinTrack. Check your connection and try again."
        : body.success
          ? body.data.error.message
          : status === 401
            ? "Sign in to continue."
            : "The request could not be completed.",
  };
}
export function isUncertain(error: unknown) {
  const { status } = apiError(error);
  return (
    typeof status === "string" || (typeof status === "number" && status >= 500)
  );
}

const raw = fetchBaseQuery({
  baseUrl: "/api/v1/",
  credentials: "same-origin",
  cache: "no-store",
  timeout: 20_000,
});
const changed = { status: "CUSTOM_ERROR", error: "Session changed" } as const;
const signedOut = { status: 401, data: null } as const;
const base: BaseQueryFn<
  string | FetchArgs,
  unknown,
  FetchBaseQueryError
> = async (args, api, extra) => {
  const current = () =>
    (api.getState() as { security: typeof initialSecurity }).security;
  const epoch = current().epoch;
  const request = typeof args === "string" ? { url: args } : args;
  const signingIn = ["auth/login", "auth/register"].includes(request.url);
  if (current().expired && !signingIn) return { error: signedOut };
  const write =
    request.method && !["GET", "HEAD", "OPTIONS"].includes(request.method);
  async function csrf() {
    const result = await raw("auth/csrf", api, extra);
    if (current().epoch !== epoch) return { error: changed };
    if (result.error) return result;
    const parsed = token.safeParse(result.data);
    if (!parsed.success)
      return {
        error: {
          status: "CUSTOM_ERROR",
          error: "Invalid CSRF response",
        } as const,
      };
    api.dispatch(security.actions.csrfReceived(parsed.data.csrfToken));
    return { data: parsed.data };
  }
  const send = () =>
    raw(
      write
        ? {
            ...request,
            headers: { ...request.headers, "X-CSRF-Token": current().csrf },
          }
        : request,
      api,
      extra,
    );
  if (write && !current().csrf) {
    const bootstrap = await csrf();
    if (bootstrap.error) return { error: bootstrap.error };
  }
  let result = await send();
  if (current().epoch !== epoch) return { error: changed };
  if (write && apiError(result.error).code === "CSRF") {
    // A CSRF rejection happens before any financial operation.
    const bootstrap = await csrf();
    if (bootstrap.error) return { error: bootstrap.error };
    result = await send();
  }
  if (current().epoch !== epoch) return { error: changed };
  if (
    apiError(result.error).code === "AUTH_REQUIRED" &&
    !signingIn &&
    current().authenticated
  ) {
    api.dispatch(sessionBoundary(true));
    for (const operation of api.dispatch(
      workspaceApi.util.getRunningQueriesThunk(),
    ))
      operation.abort();
    for (const operation of api.dispatch(
      workspaceApi.util.getRunningMutationsThunk(),
    ))
      operation.abort();
    api.dispatch(workspaceApi.util.resetApiState());
    return { error: signedOut };
  }
  if (!result.error) {
    if (
      request.url === "auth/me" &&
      sessionSchema.safeParse(result.data).success
    )
      api.dispatch(security.actions.sessionSeen());
    if (signingIn || request.url === "auth/change-password") {
      const parsed = token.safeParse(result.data);
      if (parsed.success)
        api.dispatch(security.actions.csrfReceived(parsed.data.csrfToken));
    }
  }
  return result;
};

export const workspaceApi = createApi({
  reducerPath: "workspaceApi",
  baseQuery: base,
  tagTypes: [
    "Identity",
    "WorkspaceView",
    "Ledger",
    "Accounts",
    "Dashboard",
    "Monthly",
    "Budgets",
    "Reports",
    "Settings",
  ],
  keepUnusedDataFor: 0,
  endpoints: (builder) => ({
    session: builder.query<Session, void>({
      query: () => "auth/me",
      transformResponse: (body: unknown) => sessionSchema.parse(body),
      providesTags: ["Identity"],
    }),
    signIn: builder.mutation<Session, Login>({
      query: (body) => ({ url: "auth/login", method: "POST", body }),
      transformResponse: (body: unknown) => authReceipt.parse(body),
    }),
    registerUser: builder.mutation<Session, Register>({
      query: (body) => ({ url: "auth/register", method: "POST", body }),
      transformResponse: (body: unknown) => authReceipt.parse(body),
    }),
    logout: builder.mutation<void, void>({
      query: () => ({ url: "auth/logout", method: "POST" }),
    }),
    changePassword: builder.mutation<{ csrfToken: string }, Password>({
      query: (body) => ({ url: "auth/change-password", method: "POST", body }),
      invalidatesTags: ["Identity"],
    }),
    sessions: builder.query<{ sessions: ActiveSession[] }, void>({
      query: () => "auth/sessions",
      providesTags: ["Identity"],
    }),
    revoke: builder.mutation<void, string>({
      query: (id) => ({
        url: "auth/sessions/" + encodeURIComponent(id),
        method: "DELETE",
      }),
      invalidatesTags: ["Identity"],
    }),
    workspace: builder.query<ApiEnvelope<Workspace>, void>({
      query: () => "workspace",
      providesTags: ["WorkspaceView"],
    }),
  }),
});
