import {
  configureStore,
  createSlice,
  type PayloadAction,
} from "@reduxjs/toolkit";
import { useDispatch, useSelector, useStore } from "react-redux";
import { useContext } from "react";
import { workspaceApi, securityReducer } from "./api";
import { WorkspaceData } from "./workspace-context";
import { forgetWorkspaceRequests } from "./financial-actions";
import { latestMonth, selectableMonths } from "@/mocks/ledger";
import { readPreference } from "@/features/theme/preferences";
import {
  commitDurable,
  financialReducer,
  storageStatus,
  type FinancialState,
} from "@/features/financial/state";
import {
  financialRepository,
  type FinancialRepository,
} from "@/features/financial/repository";
import {
  datasetSchema,
  monthSchema,
  type Dataset,
} from "@/features/financial/model";
import { datasetIssue } from "@/features/financial/integrity";
import {
  prepareImport,
  prepareUndo,
  type ImportChange,
} from "@/features/statement-import/import-commands";
import type { ImportRequest } from "@/features/statement-import/import-review";
import { createDemoDataset } from "@/features/financial/seed";
import { defaultFinancialPreferences } from "@/features/financial/planning-seed";
import { resolveTheme, type ThemeChoice } from "@/features/theme/preferences";

const workspace = createSlice({
  name: "workspace",
  initialState: () => ({
    month: readPreference<string>("month", selectableMonths, latestMonth),
    theme: readPreference<ThemeChoice>(
      "theme",
      ["dark", "light", "system"],
      "dark",
    ),
    sidebar: readPreference(
      "sidebar",
      ["expanded", "collapsed"] as const,
      "expanded",
    ),
  }),
  reducers: {
    selectMonth(state, action: PayloadAction<string>) {
      if (monthSchema.safeParse(action.payload).success)
        state.month = action.payload;
    },
    toggleTheme(state) {
      state.theme = resolveTheme(state.theme) === "dark" ? "light" : "dark";
    },
    setTheme(state, action: PayloadAction<ThemeChoice>) {
      state.theme = action.payload;
    },
    setSidebar(state, action: PayloadAction<"expanded" | "collapsed">) {
      state.sidebar = action.payload;
    },
    toggleSidebar(state) {
      state.sidebar = state.sidebar === "expanded" ? "collapsed" : "expanded";
    },
  },
  extraReducers(builder) {
    builder.addCase(commitDurable, (state, { payload }) => {
      if (payload.month) state.month = payload.month;
    });
  },
});

export const { selectMonth, setSidebar, setTheme, toggleTheme, toggleSidebar } =
  workspace.actions;
export function createAppStore(
  repository: FinancialRepository | null = financialRepository(),
) {
  const restored = repository?.load();
  const settings = workspace.getInitialState();
  const financial: FinancialState = {
    data: restored?.data ?? {
      accounts: [],
      categories: [],
      transactions: [],
      events: [],
      allocations: [],
      vendors: [],
      contributions: [],
      merchantRules: [],
      importBatches: [],
      planning: {
        budgets: [],
        categoryBudgets: [],
        recurring: [],
        occurrences: [],
        goals: [],
        savings: [],
        loans: [],
        loanPayments: [],
        preferences: defaultFinancialPreferences,
      },
    },
    revision: 0,
    storageIssue: restored?.issue,
    storageBlocked: restored?.blocked,
  };
  const store = configureStore({
    reducer: {
      workspace: workspace.reducer,
      financial: financialReducer,
      security: securityReducer,
      [workspaceApi.reducerPath]: workspaceApi.reducer,
    },
    middleware: (getDefault) => getDefault().concat(workspaceApi.middleware),
    devTools: Boolean(repository) && import.meta.env.DEV,
    preloadedState: {
      workspace: {
        ...settings,
        month:
          restored?.month ??
          (repository
            ? settings.month
            : new Date()
                .toLocaleDateString("sv-SE", { timeZone: "Asia/Kolkata" })
                .slice(0, 7)),
      },
      financial,
    },
  });
  let revision = restored?.initialized ? 0 : -1;
  let month = restored?.initialized ? store.getState().workspace.month : "";
  function persist() {
    if (!repository) return;
    const state = store.getState();
    if (
      state.financial.storageBlocked ||
      (revision === state.financial.revision && month === state.workspace.month)
    )
      return;
    revision = state.financial.revision;
    month = state.workspace.month;
    const issue = repository.save(state.financial.data, month);
    if (issue !== state.financial.storageIssue)
      store.dispatch(storageStatus(issue));
  }
  if (repository) {
    store.subscribe(persist);
    persist();
  } else {
    let epoch = store.getState().security.epoch;
    store.subscribe(() => {
      const current = store.getState().security.epoch;
      if (current !== epoch) {
        epoch = current;
        forgetWorkspaceRequests(store);
      }
    });
  }
  function durable(
    result: ImportChange | string,
    planning = false,
    replacementMonth?: string,
  ) {
    if (!repository)
      return "Connect to the authorized workspace to save financial changes.";
    if (typeof result === "string") return result;
    const state = store.getState();
    if (state.financial.storageBlocked && !replacementMonth)
      return state.financial.storageIssue ?? "Browser storage is blocked.";
    const nextMonth = replacementMonth ?? state.workspace.month;
    const issue = repository.save(result.data, nextMonth, true);
    if (issue) {
      const failure =
        (planning
          ? "Financial data was not changed. "
          : "The ledger and import history were not changed. ") + issue;
      store.dispatch(storageStatus(failure));
      return failure;
    }
    revision = state.financial.revision + 1;
    month = nextMonth;
    store.dispatch(commitDurable({ ...result, month: replacementMonth }));
    return undefined;
  }
  return Object.assign(store, {
    mode: repository ? ("demo" as const) : ("private" as const),
    restoreFinancialData: (snapshot: Dataset, selectedMonth: string) => {
      const parsed = datasetSchema.safeParse(snapshot);
      if (!parsed.success || !monthSchema.safeParse(selectedMonth).success)
        return "This backup has invalid financial data or a missing selected month.";
      return durable(
        datasetIssue(parsed.data) ?? {
          data: parsed.data,
          message: "Backup restored.",
        },
        true,
        selectedMonth,
      );
    },
    resetDemoData: () =>
      durable(
        { data: createDemoDataset(), message: "Demo data reset." },
        true,
        latestMonth,
      ),
    commitPlanning: (change: (data: Dataset) => ImportChange | string) => {
      const result = change(store.getState().financial.data);
      if (typeof result === "string") return result;
      const parsed = datasetSchema.safeParse(result.data);
      return !parsed.success
        ? "Enter valid values for this financial operation."
        : durable(
            datasetIssue(parsed.data) ?? { ...result, data: parsed.data },
            true,
          );
    },
    commitStatementImport: (request: ImportRequest) =>
      durable(prepareImport(store.getState().financial.data, request)),
    undoStatementImport: (batchId: string) =>
      durable(
        prepareUndo(
          store.getState().financial.data,
          batchId,
          new Date().toISOString(),
        ),
      ),
  });
}
export const useAppStore =
  useStore.withTypes<ReturnType<typeof createAppStore>>();
export const useAppDispatch =
  useDispatch.withTypes<ReturnType<typeof createAppStore>["dispatch"]>();
type RootState = ReturnType<ReturnType<typeof createAppStore>["getState"]>;
export function useAppSelector<T>(selector: (state: RootState) => T): T {
  const view = useContext(WorkspaceData);
  return useSelector((state: RootState) =>
    selector(
      view
        ? {
            ...state,
            financial: {
              ...state.financial,
              data: view.dataset,
              revision: view.revision,
            },
          }
        : state,
    ),
  );
}

export { useFinancialCommand } from "./financial-actions";
