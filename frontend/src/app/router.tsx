import { lazy, Suspense } from "react";
import { createBrowserRouter } from "react-router-dom";
import { AppShell, PlaceholderPage } from "@/layouts/app-shell";
import { Dashboard } from "@/features/dashboard/dashboard";
import { CategoriesPage } from "@/features/categories/categories-page";
import { AccountsPage } from "@/features/accounts/accounts-page";
import { TransactionsPage } from "@/features/transactions/transactions-page";
import { MonthlyExpensesPage } from "@/features/monthly-expenses/monthly-expenses-page";
const EventsPage = lazy(async () => ({
  default: (await import("@/features/events/events-page")).EventsPage,
}));
const EventDetailsPage = lazy(async () => ({
  default: (await import("@/features/events/event-details-page"))
    .EventDetailsPage,
}));
const StatementImportPage = lazy(async () => ({
  default: (await import("@/features/statement-import/statement-import-page"))
    .StatementImportPage,
}));

export const router = createBrowserRouter([
  {
    element: <AppShell />,
    children: [
      { index: true, element: <Dashboard /> },
      { path: "categories", element: <CategoriesPage /> },
      { path: "accounts", element: <AccountsPage /> },
      { path: "transactions", element: <TransactionsPage /> },
      { path: "monthly-expenses", element: <MonthlyExpensesPage /> },
      {
        path: "events",
        element: (
          <Suspense fallback={<p role="status">Loading events…</p>}>
            <EventsPage />
          </Suspense>
        ),
      },
      {
        path: "events/:eventId",
        element: (
          <Suspense fallback={<p role="status">Loading event…</p>}>
            <EventDetailsPage />
          </Suspense>
        ),
      },
      {
        path: "import",
        element: (
          <Suspense fallback={<p role="status">Loading statement import…</p>}>
            <StatementImportPage />
          </Suspense>
        ),
      },
      { path: "*", element: <PlaceholderPage /> },
    ],
  },
]);
