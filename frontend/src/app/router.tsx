import { lazy, Suspense } from "react";
import { createBrowserRouter, type RouteObject } from "react-router-dom";
import {
  AuthFrame,
  CredentialsPage,
  SessionGate,
} from "@/features/auth/session-ui";
import { Button } from "@/components/ui/button";
import { SecurityPage } from "@/features/auth/security-page";
import { AuthenticatedWorkspace } from "./workspace-view";
import { AppShell, PlaceholderPage } from "@/layouts/app-shell";
import { Dashboard } from "@/features/dashboard/dashboard";
import { CategoriesPage } from "@/features/categories/categories-page";
import { AccountsPage } from "@/features/accounts/accounts-page";
import { TransactionsPage } from "@/features/transactions/transactions-page";
import { MonthlyExpensesPage } from "@/features/monthly-expenses/monthly-expenses-page";
const EventsPage = lazy(async () => ({
  default: (await import("@/features/events/events-page")).EventsPage,
}));
const BudgetsPage = lazy(async () => ({
  default: (await import("@/features/planning/budgets-page")).BudgetsPage,
}));
const RecurringPage = lazy(async () => ({
  default: (await import("@/features/planning/recurring-page")).RecurringPage,
}));
const SavingsPage = lazy(async () => ({
  default: (await import("@/features/planning/savings-page")).SavingsPage,
}));
const LoansPage = lazy(async () => ({
  default: (await import("@/features/planning/loans-page")).LoansPage,
}));
const ReportsPage = lazy(async () => ({
  default: (await import("@/features/planning/reports-page")).ReportsPage,
}));
const SettingsPage = lazy(async () => ({
  default: (await import("@/features/planning/settings-page")).SettingsPage,
}));
const EventDetailsPage = lazy(async () => ({
  default: (await import("@/features/events/event-details-page"))
    .EventDetailsPage,
}));
const StatementImportPage = lazy(async () => ({
  default: (await import("@/features/statement-import/statement-import-page"))
    .StatementImportPage,
}));

const pages: RouteObject[] = [
  { index: true, element: <Dashboard /> },
  { path: "categories", element: <CategoriesPage /> },
  { path: "accounts", element: <AccountsPage /> },
  { path: "transactions", element: <TransactionsPage /> },
  { path: "monthly-expenses", element: <MonthlyExpensesPage /> },
  {
    path: "budgets",
    element: (
      <Suspense fallback={<p role="status">Loading budgets…</p>}>
        <BudgetsPage />
      </Suspense>
    ),
  },
  {
    path: "recurring",
    element: (
      <Suspense fallback={<p role="status">Loading recurring expenses…</p>}>
        <RecurringPage />
      </Suspense>
    ),
  },
  {
    path: "goals",
    element: (
      <Suspense fallback={<p role="status">Loading savings goals…</p>}>
        <SavingsPage />
      </Suspense>
    ),
  },
  {
    path: "loans/:loanId?",
    element: (
      <Suspense fallback={<p role="status">Loading loans…</p>}>
        <LoansPage />
      </Suspense>
    ),
  },
  {
    path: "reports",
    element: (
      <Suspense fallback={<p role="status">Loading reports…</p>}>
        <ReportsPage />
      </Suspense>
    ),
  },
  {
    path: "settings",
    element: (
      <Suspense fallback={<p role="status">Loading settings…</p>}>
        <SettingsPage />
      </Suspense>
    ),
  },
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
];

export const demoMode =
  window.location.pathname === "/demo" ||
  window.location.pathname.startsWith("/demo/");

export const router = createBrowserRouter(
  [
    {
      errorElement: (
        <AuthFrame
          title="This page could not load"
          description="Reload MD FinTrack to try this page again."
        >
          <Button variant="primary" onClick={() => window.location.reload()}>
            Reload page
          </Button>
        </AuthFrame>
      ),
      children: demoMode
        ? [{ element: <AppShell />, children: pages }]
        : [
            { path: "login", element: <CredentialsPage key="sign-in" /> },
            {
              path: "register",
              element: <CredentialsPage key="registration" registration />,
            },
            {
              element: <SessionGate />,
              children: [
                {
                  element: <AuthenticatedWorkspace />,
                  children: [
                    ...pages,
                    { path: "settings/security", element: <SecurityPage /> },
                  ],
                },
              ],
            },
          ],
    },
  ],
  { basename: demoMode ? "/demo" : "/" },
);
