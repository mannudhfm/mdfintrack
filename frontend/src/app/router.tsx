import { createBrowserRouter } from "react-router-dom";
import { AppShell, PlaceholderPage } from "@/layouts/app-shell";
import { Dashboard } from "@/features/dashboard/dashboard";
import { CategoriesPage } from "@/features/categories/categories-page";
import { AccountsPage } from "@/features/accounts/accounts-page";
import { TransactionsPage } from "@/features/transactions/transactions-page";
import { MonthlyExpensesPage } from "@/features/monthly-expenses/monthly-expenses-page";

export const router = createBrowserRouter([
  {
    element: <AppShell />,
    children: [
      { index: true, element: <Dashboard /> },
      { path: "categories", element: <CategoriesPage /> },
      { path: "accounts", element: <AccountsPage /> },
      { path: "transactions", element: <TransactionsPage /> },
      { path: "monthly-expenses", element: <MonthlyExpensesPage /> },
      { path: "*", element: <PlaceholderPage /> },
    ],
  },
]);
