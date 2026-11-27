import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Provider } from "react-redux";
import { RouterProvider } from "react-router-dom";
import "@fontsource-variable/inter";
import "@/styles/index.css";
import { createAppStore } from "@/app/store";
import { router } from "@/app/router";

const root = document.getElementById("root");
if (!root) throw new Error("Missing app root");

createRoot(root).render(
  <StrictMode>
    <Provider store={createAppStore()}>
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
