import {
  configureStore,
  createSlice,
  type PayloadAction,
} from "@reduxjs/toolkit";
import { useDispatch, useSelector } from "react-redux";
import { latestMonth, selectableMonths } from "@/mocks/ledger";
import { readPreference } from "@/features/theme/preferences";
import {
  execute,
  financialReducer,
  storageStatus,
  type FinancialCommand,
  type FinancialState,
} from "@/features/financial/state";
import {
  financialRepository,
  type FinancialRepository,
} from "@/features/financial/repository";
import { monthSchema } from "@/features/financial/model";

const workspace = createSlice({
  name: "workspace",
  initialState: () => ({
    month: readPreference<string>("month", selectableMonths, latestMonth),
    theme: readPreference("theme", ["dark", "light"] as const, "dark"),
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
      state.theme = state.theme === "dark" ? "light" : "dark";
    },
    toggleSidebar(state) {
      state.sidebar = state.sidebar === "expanded" ? "collapsed" : "expanded";
    },
  },
});

export const { selectMonth, toggleTheme, toggleSidebar } = workspace.actions;
export function createAppStore(
  repository: FinancialRepository = financialRepository(),
) {
  const restored = repository.load();
  const settings = workspace.getInitialState();
  const financial: FinancialState = {
    data: restored.data,
    revision: 0,
    storageIssue: restored.issue,
    storageBlocked: restored.blocked,
  };
  const store = configureStore({
    reducer: { workspace: workspace.reducer, financial: financialReducer },
    preloadedState: {
      workspace: { ...settings, month: restored.month ?? settings.month },
      financial,
    },
  });
  let revision = restored.initialized ? 0 : -1;
  let month = restored.initialized ? store.getState().workspace.month : "";
  function persist() {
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
  store.subscribe(persist);
  persist();
  return store;
}
export const useAppDispatch =
  useDispatch.withTypes<ReturnType<typeof createAppStore>["dispatch"]>();
export const useAppSelector =
  useSelector.withTypes<
    ReturnType<ReturnType<typeof createAppStore>["getState"]>
  >();

export function useFinancialCommand() {
  const dispatch = useAppDispatch();
  return (command: FinancialCommand) =>
    dispatch((send, getState) => {
      send(execute(command));
      const notice = getState().financial.notice;
      return notice?.error ? notice.message : undefined;
    });
}
