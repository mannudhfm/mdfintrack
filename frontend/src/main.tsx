import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Provider } from "react-redux";
import { RouterProvider } from "react-router-dom";
import "@fontsource-variable/inter";
import "@/styles/index.css";
import { createAppStore } from "@/app/store";
import { demoMode, router } from "@/app/router";
import { observeSessionChanges } from "@/features/auth/session";
import { workspaceApi, sessionBoundary } from "@/app/api";
import { configureFinancialDisplay } from "@/utils/format";
import { pwaInstaller } from "@/features/theme/pwa-install";

const root = document.getElementById("root");
if (!root) throw new Error("Missing app root");
const store = demoMode ? createAppStore() : createAppStore(null);
const applyPreferences = () =>
  configureFinancialDisplay(
    store.getState().financial.data.planning.preferences,
  );
applyPreferences();
store.subscribe(applyPreferences);
pwaInstaller.watch();

if (!demoMode) {
  function refreshSession() {
    root!.hidden = true;
    store.dispatch(sessionBoundary(false));
    for (const active of store.dispatch(
      workspaceApi.util.getRunningQueriesThunk(),
    ))
      active.abort();
    for (const active of store.dispatch(
      workspaceApi.util.getRunningMutationsThunk(),
    ))
      active.abort();
    store.dispatch(workspaceApi.util.resetApiState());
    window.location.reload();
  }
  observeSessionChanges(refreshSession);
  window.addEventListener("pagehide", (event) => {
    if (event.persisted) root.hidden = true;
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) refreshSession();
  });
}

createRoot(root).render(
  <StrictMode>
    <Provider store={store}>
      <RouterProvider router={router} />
    </Provider>
  </StrictMode>,
);

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch(() => {
      // Online navigation remains available if offline caching cannot be enabled.
    });
  });
}
