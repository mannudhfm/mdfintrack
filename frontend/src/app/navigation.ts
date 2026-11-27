import {
  LayoutDashboard,
  ArrowLeftRight,
  CalendarDays,
  PartyPopper,
  FileUp,
  Wallet,
  Shapes,
  PieChart,
  Repeat2,
  Target,
  Landmark,
  ChartNoAxesCombined,
  Settings,
} from "lucide-react";

export const navigation = [
  {
    label: "Overview",
    items: [{ label: "Dashboard", path: "/", icon: LayoutDashboard }],
  },
  {
    label: "Transactions",
    items: [
      {
        label: "All Transactions",
        path: "/transactions",
        icon: ArrowLeftRight,
      },
      {
        label: "Monthly Expenses",
        path: "/monthly-expenses",
        icon: CalendarDays,
      },
      { label: "Events & Functions", path: "/events", icon: PartyPopper },
      { label: "Statement Import", path: "/import", icon: FileUp },
    ],
  },
  {
    label: "Financial Management",
    items: [
      { label: "Accounts", path: "/accounts", icon: Wallet },
      { label: "Categories", path: "/categories", icon: Shapes },
      { label: "Budgets", path: "/budgets", icon: PieChart },
      { label: "Recurring Expenses", path: "/recurring", icon: Repeat2 },
      { label: "Savings Goals", path: "/goals", icon: Target },
      { label: "Loans & Debts", path: "/loans", icon: Landmark },
    ],
  },
  {
    label: "Analytics",
    items: [
      {
        label: "Reports & Insights",
        path: "/reports",
        icon: ChartNoAxesCombined,
      },
    ],
  },
  {
    label: "Preferences",
    items: [{ label: "Settings", path: "/settings", icon: Settings }],
  },
];
export const routes = navigation.flatMap(({ items }) => items);
