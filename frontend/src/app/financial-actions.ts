import { useRef, useState } from "react";
import { useAppDispatch, useAppSelector, useAppStore } from "./store";
import { useWorkspaceData } from "./workspace-context";
import { financeApi } from "./finance-api";
import { apiError, isUncertain, type Receipt, type RemoteRequest } from "./api";
import {
  execute,
  remoteNotice,
  type FinancialCommand,
} from "@/features/financial/state";
import type { Dataset, Transaction } from "@/features/financial/model";
import type { ImportChange } from "@/features/statement-import/import-commands";

export type SaveResult = string | undefined | Promise<string | undefined>;
export const pathPart = encodeURIComponent;
export const request = (
  url: string,
  method: RemoteRequest["method"],
  body?: unknown,
): RemoteRequest => ({ url, method, body });
type PendingRetry = { key: string; revision: number; request: RemoteRequest };
type Store = ReturnType<typeof useAppStore>;
const outstanding = new WeakMap<
  Store,
  { epoch: number; requests: Map<string, PendingRetry> }
>();
export function forgetWorkspaceRequests(store: object) {
  outstanding.delete(store as Store);
}

export function useRemoteWrite() {
  const [pending, setPending] = useState(false);
  const active = useRef(false);
  const store = useAppStore(),
    view = useWorkspaceData();
  const scope = useAppSelector((state) => state.security.epoch);
  const [send] = financeApi.useSaveFinancialMutation();
  async function save(
    next: RemoteRequest,
    revision = view?.revision,
    logical?: string,
    received?: (receipt: Receipt) => void,
    failed?: (code: string | undefined) => void,
  ) {
    if (store.mode !== "private" || revision === undefined)
      return "Open the authorized workspace to save.";
    if (active.current) return "This change is being saved.";
    if (!navigator.onLine) return "You are offline. Reconnect before saving.";
    if (store.getState().security.expired)
      return "Your session expired. Sign in again to save.";
    if (scope !== store.getState().security.epoch)
      return "This session has changed.";
    let entry = outstanding.get(store);
    if (entry?.epoch !== scope) {
      entry = { epoch: scope, requests: new Map() };
      outstanding.set(store, entry);
    }
    const identity = logical ?? JSON.stringify(next);
    const retries = entry.requests;
    const operation = retries.get(identity) ?? {
      request: next,
      revision,
      key: crypto.randomUUID(),
    };
    active.current = true;
    setPending(true);
    try {
      const result = await send(operation).unwrap();
      retries.delete(identity);
      if (scope !== store.getState().security.epoch)
        return "This session has changed.";
      if (view) {
        const key = view.ledger;
        const current = financeApi.endpoints.projection.select(key)(
          store.getState(),
        ).data;
        if ((current?.revision ?? -1) < result.revision) {
          await store.dispatch(
            financeApi.endpoints.projection.initiate(key, {
              subscribe: false,
              forceRefetch: true,
            }),
          );
        }
      }
      if (scope !== store.getState().security.epoch)
        return "This session has changed.";
      store.dispatch(remoteNotice({ message: result.message, error: false }));
      received?.(result);
      return undefined;
    } catch (error) {
      const failure = apiError(error);
      const security = store.getState().security;
      if (scope !== security.epoch || security.expired) {
        retries.delete(identity);
        return security.expired
          ? "Your session expired. Sign in again to save."
          : "This session has changed.";
      }
      if (isUncertain(error)) retries.set(identity, operation);
      else retries.delete(identity);
      const message =
        failure.status === 412
          ? "The workspace changed. Reopen the editor to review the latest records."
          : isUncertain(error)
            ? failure.message +
              " Retry this same submission to check whether it was saved."
            : failure.message;
      failed?.(failure.code);
      store.dispatch(remoteNotice({ message, error: true }));
      return message;
    } finally {
      active.current = false;
      setPending(false);
    }
  }
  return { pending, save };
}

function upsertRequest<T extends { id: string }>(
  url: string,
  value: T,
  exists: boolean,
) {
  const { id, ...body } = value;
  return request(
    exists ? url + "/" + pathPart(id) : url,
    exists ? "PATCH" : "POST",
    body,
  );
}

export function transactionPayload(row: Transaction) {
  const {
    id,
    source,
    externalId,
    createdAt,
    updatedAt,
    statement,
    editRevision,
    ...posting
  } = row;
  void id;
  void source;
  void externalId;
  void createdAt;
  void updatedAt;
  void statement;
  void editRevision;
  return posting;
}
function coreRequest(data: Dataset, command: FinancialCommand, edit?: boolean) {
  switch (command.kind) {
    case "save-transaction": {
      const row = command.row,
        body = transactionPayload(row);
      if (edit ?? data.transactions.some((item) => item.id === row.id))
        return request("transactions/" + pathPart(row.id), "PATCH", {
          ...body,
          subcategoryId:
            "subcategoryId" in row ? (row.subcategoryId ?? null) : null,
          eventId: "eventId" in row ? (row.eventId ?? null) : null,
          vendorId: "vendorId" in row ? (row.vendorId ?? null) : null,
          allocationId:
            "allocationId" in row ? (row.allocationId ?? null) : null,
          contributionId:
            "contributionId" in row ? (row.contributionId ?? null) : null,
        });
      if (row.type === "refund" || row.type === "transfer") {
        const { type, ...movement } = body;
        const route =
          type === "refund"
            ? "refunds"
            : row.type === "transfer" &&
                data.accounts.some(
                  (account) =>
                    account.id === row.destinationAccountId &&
                    account.type === "credit",
                )
              ? "credit-card-repayments"
              : "transfers";
        return request(route, "POST", movement);
      }
      return request("transactions", "POST", body);
    }
    case "delete-transactions":
      return command.ids.length === 1
        ? request("transactions/" + pathPart(command.ids[0]), "DELETE")
        : request("transactions/bulk/delete", "POST", { ids: command.ids });
    case "assign-category":
      return request("transactions/bulk/category", "POST", {
        ids: command.ids,
        categoryId: command.categoryId,
      });
    case "save-category":
      return upsertRequest(
        "categories",
        command.category,
        data.categories.some((row) => row.id === command.category.id),
      );
    case "save-account":
      return upsertRequest(
        "accounts",
        command.account,
        data.accounts.some((row) => row.id === command.account.id),
      );
    case "save-event":
      return (edit ?? data.events.some((row) => row.id === command.event.id))
        ? upsertRequest(
            "events",
            { ...command.event, allowOverrun: command.allowOverrun },
            true,
          )
        : request("events", "POST", {
            ...command.event,
            allowOverrun: command.allowOverrun,
          });
    case "save-allocation": {
      const { eventId, ...allocation } = command.allocation;
      return upsertRequest(
        "events/" + pathPart(eventId) + "/allocations",
        { ...allocation, allowOverrun: command.allowOverrun },
        data.allocations.some((row) => row.id === allocation.id),
      );
    }
    case "save-vendor": {
      const { eventId, ...vendor } = command.vendor;
      return upsertRequest(
        "events/" + pathPart(eventId) + "/vendors",
        vendor,
        data.vendors.some((row) => row.id === vendor.id),
      );
    }
    case "save-contribution": {
      const { eventId, ...contribution } = command.contribution;
      return upsertRequest(
        "events/" + pathPart(eventId) + "/contributions",
        contribution,
        data.contributions.some((row) => row.id === contribution.id),
      );
    }
    case "assign-event": {
      const row = data.transactions.find(
        (row) => row.id === command.transactionId,
      );
      const eventId =
        command.eventId ?? (row?.type === "expense" ? row.eventId : undefined);
      return eventId
        ? request(
            "events/" +
              pathPart(eventId) +
              "/transactions/" +
              pathPart(command.transactionId),
            "PATCH",
            { detach: !command.eventId, confirmLinks: command.detachLinks },
          )
        : undefined;
    }
    case "save-rule":
      return upsertRequest(
        "merchant-rules",
        command.rule,
        data.merchantRules.some((row) => row.id === command.rule.id),
      );
    case "delete-rule":
      return request("merchant-rules/" + pathPart(command.id), "DELETE");
  }
}

export function useFinancialCommand(pinRevision = false) {
  const dispatch = useAppDispatch(),
    store = useAppStore(),
    view = useWorkspaceData();
  const remote = useRemoteWrite();
  const opened = useRef(view?.revision);
  function run(
    command: FinancialCommand,
    edit?: boolean,
    options?: { revision?: number; received?: (receipt: Receipt) => void },
  ): SaveResult {
    if (store.mode === "private") {
      if (!view) return "Open the authorized workspace to save.";
      const next = coreRequest(view.dataset, command, edit);
      return next
        ? remote.save(
            next,
            options?.revision ?? (pinRevision ? opened.current : undefined),
            undefined,
            options?.received,
          )
        : "The financial record is no longer available.";
    }
    return dispatch((send, getState) => {
      send(execute(command));
      const notice = getState().financial.notice;
      return notice?.error ? notice.message : undefined;
    });
  }
  return Object.assign(run, { pending: remote.pending });
}
export function usePlanningCommit() {
  const store = useAppStore(),
    remote = useRemoteWrite();
  return (
    next: RemoteRequest,
    local: (data: Dataset) => ImportChange | string,
    revision?: number,
  ): SaveResult =>
    store.mode === "private"
      ? remote.save(next, revision)
      : store.commitPlanning(local);
}
