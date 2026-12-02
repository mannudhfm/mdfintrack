import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import {
  applyFinancialCommand,
  type FinancialCommand,
} from "./domain-commands";
import type { Dataset } from "./model";
import { createDemoDataset } from "./seed";
import { sessionBoundary } from "@/app/api";
export {
  applyFinancialCommand,
  type FinancialCommand,
} from "./domain-commands";

export type FinancialState = {
  data: Dataset;
  notice?: { message: string; error: boolean };
  storageIssue?: string;
  storageBlocked?: boolean;
  revision: number;
};

const slice = createSlice({
  name: "financial",
  initialState: (): FinancialState => ({
    data: createDemoDataset(),
    revision: 0,
  }),
  reducers: {
    execute(state, action: PayloadAction<FinancialCommand>) {
      const result = applyFinancialCommand(state.data, action.payload);
      if (typeof result === "string") {
        state.notice = { message: result, error: true };
        return;
      }
      state.data = result.data;
      state.notice = { message: result.message, error: false };
      state.revision++;
    },
    storageStatus(state, action: PayloadAction<string | undefined>) {
      state.storageIssue = action.payload;
    },
    dismissNotice(state) {
      state.notice = undefined;
    },
    remoteNotice(state, action: PayloadAction<FinancialState["notice"]>) {
      state.notice = action.payload;
    },
    commitDurable(
      state,
      action: PayloadAction<{ data: Dataset; message: string; month?: string }>,
    ) {
      state.data = action.payload.data;
      state.notice = { message: action.payload.message, error: false };
      state.storageIssue = undefined;
      state.storageBlocked = false;
      state.revision++;
    },
  },
  extraReducers(builder) {
    builder.addCase(sessionBoundary, (state) => {
      state.notice = undefined;
    });
  },
});
export const {
  execute,
  storageStatus,
  dismissNotice,
  commitDurable,
  remoteNotice,
} = slice.actions;
export const financialReducer = slice.reducer;
