import {
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { useLocation } from "react-router-dom";
import { AppShell } from "@/layouts/app-shell";
import { useAppDispatch, selectMonth, setTheme, setSidebar } from "./store";
import { WorkspaceData } from "./workspace-context";
import { financeApi } from "./finance-api";
import { apiError } from "./api";
import { AuthFrame } from "@/features/auth/session-ui";
import { Button } from "@/components/ui/button";
import { configureFinancialDisplay } from "@/utils/format";

function subscribe(update: () => void) {
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  return () => {
    window.removeEventListener("online", update);
    window.removeEventListener("offline", update);
  };
}
const connected = () => navigator.onLine;
const referenceRoutes = new Set([
  "/",
  "/transactions",
  "/accounts",
  "/monthly-expenses",
  "/settings",
  "/settings/security",
]);
export function AuthenticatedWorkspace() {
  const { pathname } = useLocation(),
    dispatch = useAppDispatch();
  const connection = useSyncExternalStore(subscribe, connected);
  const ledger = referenceRoutes.has(pathname) ? "omit" : "include";
  const projection = financeApi.useProjectionQuery(ledger);
  const settings = financeApi.useSettingsQuery();
  const initial = useRef(false);
  const view = projection.currentData;
  const preferences = settings.currentData?.data;
  const { refetch } = projection;
  const wasOffline = useRef(!connection);
  useLayoutEffect(() => {
    if (!view || !preferences || initial.current) return;
    initial.current = true;
    if (view.data.month) dispatch(selectMonth(view.data.month));
    if (preferences.appearance) {
      dispatch(setTheme(preferences.appearance.theme));
      dispatch(setSidebar(preferences.appearance.sidebar));
    }
  }, [view, preferences, dispatch]);
  useLayoutEffect(() => {
    if (view) configureFinancialDisplay(view.data.dataset.planning.preferences);
  }, [view]);
  useEffect(() => {
    if (connection && wasOffline.current) void refetch();
    wasOffline.current = !connection;
  }, [connection, refetch]);
  if (!view || settings.isLoading) {
    if (projection.isError)
      return (
        <AuthFrame
          title="Workspace unavailable"
          description="Your financial records could not be loaded."
        >
          <p role="alert">{apiError(projection.error).message}</p>
          <Button onClick={() => void projection.refetch()}>Try again</Button>
        </AuthFrame>
      );
    return (
      <AuthFrame
        title="Loading your workspace"
        description="Retrieving your workspace from MD FinTrack."
      >
        <p role="status">Loading…</p>
      </AuthFrame>
    );
  }
  return (
    <WorkspaceData.Provider
      value={{ revision: view.revision, dataset: view.data.dataset, ledger }}
    >
      <AppShell offline={!connection || projection.isError} />
    </WorkspaceData.Provider>
  );
}
