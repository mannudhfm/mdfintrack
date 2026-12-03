import { useEffect, useMemo, useRef, useState } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Bell,
  ChevronDown,
  Command,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Sun,
  Wallet,
} from "lucide-react";
import { navigation, routes } from "@/app/navigation";
import {
  toggleSidebar,
  toggleTheme,
  useAppDispatch,
  useAppSelector,
  useAppStore,
} from "@/app/store";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { writePreference } from "@/features/theme/preferences";
import { useTheme } from "@/features/theme/use-theme";
import { workspaceApi } from "@/app/api";
import { financeApi } from "@/app/finance-api";
import { dismissNotice } from "@/features/financial/state";
import { dateOnly } from "@/features/financial/calculations";
import { getReminders } from "@/features/planning/reminders";

function Navigation({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav className="navigation" aria-label="Main navigation">
      {navigation.map(({ label, items }) => (
        <div className="nav-group" key={label}>
          <div className="nav-label">{label}</div>
          {items.map(({ label, path, icon: Icon }) => (
            <NavLink
              key={path}
              to={path}
              end={path !== "/events" && path !== "/loans"}
              title={label}
              aria-label={label}
              onClick={onNavigate}
              className={({ isActive }) =>
                "nav-link" + (isActive ? " active" : "")
              }
            >
              <Icon size={17} strokeWidth={1.8} aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
        </div>
      ))}
    </nav>
  );
}

function Brand() {
  return (
    <NavLink
      to="/"
      className="brand"
      aria-label="MD FinTrack personal finance dashboard"
    >
      <img src="/icon.svg" alt="" width="35" height="35" />
      <span>
        <strong>MD FinTrack</strong> <small>PERSONAL FINANCE</small>
      </span>
    </NavLink>
  );
}

function ThemeButton({ compact = false }: { compact?: boolean }) {
  const theme = useTheme();
  const dispatch = useAppDispatch();
  const current = theme === "dark" ? "Dark mode" : "Light mode";
  const label =
    theme === "dark" ? "Switch to light mode" : "Switch to dark mode";
  const Icon = theme === "dark" ? Moon : Sun;
  return (
    <Button
      variant="ghost"
      aria-label={compact ? label : current + ". " + label}
      title={label}
      className={compact ? "icon-button" : "sidebar-theme"}
      onClick={() => dispatch(toggleTheme())}
    >
      <Icon size={17} aria-hidden="true" />
      {!compact && <span>{current}</span>}
    </Button>
  );
}

export function AppShell({ offline = false }: { offline?: boolean }) {
  const demo = useAppStore().mode === "demo";
  const { currentData } = workspaceApi.useSessionQuery(undefined, {
    skip: demo,
  });
  const profile = demo
    ? "Demo User"
    : (currentData?.user.name ?? "Your account");
  const initials = demo
    ? "MD"
    : profile
        .split(/\s+/)
        .slice(0, 2)
        .map((word) => word[0])
        .join("")
        .toUpperCase();
  const theme = useTheme();
  const themeChoice = useAppSelector((state) => state.workspace.theme);
  const sidebar = useAppSelector((state) => state.workspace.sidebar);
  const month = useAppSelector((state) => state.workspace.month);
  const data = useAppSelector((state) => state.financial.data);
  const today = dateOnly(new Date());
  const reminderQuery = financeApi.useRemindersQuery(month, { skip: demo });
  const localReminders = useMemo(
    () => (demo ? getReminders(data, today, month) : []),
    [data, demo, today, month],
  );
  const reminders = demo
    ? localReminders
    : (reminderQuery.currentData?.data ?? []);
  const notice = useAppSelector((state) => state.financial.notice);
  const storageIssue = useAppSelector((state) => state.financial.storageIssue);
  const dispatch = useAppDispatch();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const route = routes.find(
    ({ path }) =>
      path === pathname ||
      ((path === "/events" || path === "/loans") &&
        pathname.startsWith(path + "/")),
  );
  const [drawer, setDrawer] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const desktopSearch = useRef<HTMLButtonElement>(null);
  const mobileSearch = useRef<HTMLButtonElement>(null);
  const searchTrigger = useRef<HTMLElement | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);

  function openSearch(trigger: HTMLElement | null) {
    searchTrigger.current = trigger;
    setQuery("");
    setSearchOpen(true);
  }

  function closeSearch() {
    setSearchOpen(false);
    requestAnimationFrame(() => searchTrigger.current?.focus());
  }

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", theme === "dark" ? "#101019" : "#f6f6fc");
  }, [theme]);
  useEffect(() => {
    writePreference("theme", themeChoice);
  }, [themeChoice]);
  useEffect(() => {
    writePreference("sidebar", sidebar);
  }, [sidebar]);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        openSearch(
          desktopSearch.current?.getClientRects().length
            ? desktopSearch.current
            : mobileSearch.current,
        );
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  const matches = routes.filter(({ label }) =>
    label.toLowerCase().includes(query.trim().toLowerCase()),
  );

  return (
    <div className="app-shell" data-sidebar={sidebar}>
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <aside className="sidebar">
        <Brand />
        <Navigation />
        <div className="sidebar-bottom">
          <ThemeButton />
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <div className="topbar-start">
            <Button
              variant="ghost"
              className="icon-button desktop-toggle"
              aria-label={
                sidebar === "expanded" ? "Collapse sidebar" : "Expand sidebar"
              }
              onClick={() => dispatch(toggleSidebar())}
            >
              {sidebar === "expanded" ? (
                <PanelLeftClose size={19} />
              ) : (
                <PanelLeftOpen size={19} />
              )}
            </Button>
            <Button
              variant="ghost"
              className="icon-button mobile-toggle"
              aria-label="Open navigation"
              onClick={() => setDrawer(true)}
            >
              <Menu size={21} />
            </Button>
            <span className="topbar-divider" />
            <span className="breadcrumb">
              {route?.label ?? "Page not found"}
            </span>
          </div>
          <div className="topbar-actions">
            <button
              ref={desktopSearch}
              type="button"
              className="search-trigger"
              onClick={(event) => openSearch(event.currentTarget)}
            >
              <Search size={16} />
              <span>Search anything...</span>
              <kbd>
                <Command size={11} /> K
              </kbd>
            </button>
            <Button
              ref={mobileSearch}
              variant="ghost"
              className="icon-button mobile-search"
              aria-label="Search"
              onClick={(event) => openSearch(event.currentTarget)}
            >
              <Search size={19} />
            </Button>
            <ThemeButton compact />
            <Dropdown.Root>
              <Dropdown.Trigger asChild>
                <Button
                  variant="ghost"
                  className="icon-button notification-trigger"
                  aria-label="Notifications"
                >
                  <Bell size={18} />
                  {reminders.length > 0 && <span />}
                </Button>
              </Dropdown.Trigger>
              <Dropdown.Portal>
                <Dropdown.Content
                  className="dropdown-content"
                  align="end"
                  sideOffset={9}
                >
                  <Dropdown.Label>Notifications</Dropdown.Label>
                  {reminders.length ? (
                    reminders.slice(0, 8).map(({ id, text, path }) => (
                      <Dropdown.Item
                        className="dropdown-item"
                        key={id}
                        onSelect={() => navigate(path)}
                      >
                        {text}
                      </Dropdown.Item>
                    ))
                  ) : (
                    <p>No active reminders.</p>
                  )}
                </Dropdown.Content>
              </Dropdown.Portal>
            </Dropdown.Root>
            <Dropdown.Root>
              <Dropdown.Trigger asChild>
                <Button
                  variant="ghost"
                  className="profile-trigger"
                  aria-label={initials + " " + profile + " profile menu"}
                >
                  <span className="avatar" aria-hidden="true">
                    {initials}
                  </span>{" "}
                  <span className="profile-name">{profile}</span>
                  <ChevronDown size={13} className="profile-chevron" />
                </Button>
              </Dropdown.Trigger>
              <Dropdown.Portal>
                <Dropdown.Content
                  className="dropdown-content"
                  align="end"
                  sideOffset={9}
                >
                  <Dropdown.Label>{profile}</Dropdown.Label>
                  <p>{demo ? "Browser-local demo" : "Personal workspace"}</p>
                  <Dropdown.Item
                    className="dropdown-item"
                    onSelect={() => navigate("/settings")}
                  >
                    <Settings size={15} /> Settings
                  </Dropdown.Item>
                  {demo ? (
                    <Dropdown.Item className="dropdown-item" asChild>
                      <a href="/login">Sign in</a>
                    </Dropdown.Item>
                  ) : (
                    <Dropdown.Item
                      className="dropdown-item"
                      onSelect={() => navigate("/settings/security")}
                    >
                      Account and security
                    </Dropdown.Item>
                  )}
                </Dropdown.Content>
              </Dropdown.Portal>
            </Dropdown.Root>
          </div>
        </header>
        <main id="main-content" className="main-content" tabIndex={-1}>
          {demo && (
            <p className="panel finance-storage">
              Demo mode · Changes stay in this browser.
            </p>
          )}
          {offline && (
            <p className="panel finance-storage warning" role="status">
              Connection unavailable. Reconnect to save financial changes.
            </p>
          )}
          {storageIssue && (
            <p className="panel finance-storage warning" role="alert">
              {storageIssue}
            </p>
          )}
          <Outlet />
        </main>
      </div>
      <Dialog
        drawer
        open={drawer}
        onOpenChange={(open) => {
          setDrawer(open);
          if (!open)
            requestAnimationFrame(() =>
              document
                .querySelector<HTMLButtonElement>(".mobile-toggle")
                ?.focus(),
            );
        }}
        title="MD FinTrack"
        description="Personal finance navigation"
      >
        <Navigation
          onNavigate={() => {
            setDrawer(false);
            requestAnimationFrame(() =>
              document.getElementById("main-content")?.focus(),
            );
          }}
        />
        <div className="sidebar-bottom">
          <ThemeButton />
        </div>
      </Dialog>
      <Dialog
        open={searchOpen}
        initialFocus={searchInput}
        onOpenChange={(open) => {
          if (!open) closeSearch();
        }}
        title="Search MD FinTrack"
        description="Find a dashboard or module by name."
      >
        <label className="search-field">
          <Search size={17} />
          <input
            ref={searchInput}
            aria-label="Search pages"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Try budgets or savings"
          />
        </label>
        <div className="search-results">
          {matches.length ? (
            matches.map(({ label, path, icon: Icon }) => (
              <Button
                key={path}
                variant="ghost"
                onClick={() => {
                  navigate(path);
                  closeSearch();
                }}
              >
                <Icon size={16} />
                {label}
              </Button>
            ))
          ) : (
            <p>No matching pages.</p>
          )}
        </div>
      </Dialog>
      {notice && (
        <div
          className={"toast " + (notice.error ? "negative" : "")}
          role={notice.error ? "alert" : "status"}
        >
          {notice.message}
          <button
            type="button"
            onClick={() => dispatch(dismissNotice())}
            aria-label="Dismiss notification"
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}

export function PlaceholderPage() {
  const { pathname } = useLocation();
  const route = routes.find(({ path }) => path === pathname);
  const Icon = route?.icon ?? Wallet;
  return (
    <section className="panel placeholder">
      <span className="metric-icon violet">
        <Icon size={25} />
      </span>
      <h1>{route?.label ?? "Page not found"}</h1>
      <p>
        {route
          ? "This module is planned for a future phase."
          : "Use the dashboard to find your way back."}
      </p>
      <Button asChild variant="primary">
        <NavLink to="/">Back to dashboard</NavLink>
      </Button>
    </section>
  );
}
