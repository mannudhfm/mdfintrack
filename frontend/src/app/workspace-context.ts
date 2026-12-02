import { createContext, useContext } from "react";
import type { Dataset } from "@/features/financial/model";

export type WorkspaceDataView = {
  dataset: Dataset;
  revision: number;
  ledger: "include" | "omit";
};
export const WorkspaceData = createContext<WorkspaceDataView | undefined>(
  undefined,
);
export function useWorkspaceData() {
  return useContext(WorkspaceData);
}
