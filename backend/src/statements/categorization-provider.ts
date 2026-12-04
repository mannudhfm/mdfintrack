import { z } from "zod";

// Provider payloads contain allowlisted catalog labels and workspace category
// IDs. The adapter never receives the source record or user information.
const catalogLabels = [
  "amazon",
  "bigbasket",
  "swiggy",
  "zomato",
  "irctc",
  "airtel",
  "netflix",
  "grocery payment",
  "utility bill",
  "mobile recharge",
  "salary credit",
] as const;
type Label = (typeof catalogLabels)[number];
const catalog = new Set<string>(catalogLabels);
const maxCandidates = 20;
const resultSchema = z.strictObject({
  index: z.number().int().nonnegative(),
  categoryId: z.string().min(1).max(160).nullable(),
  explanation: z.string().min(1).max(160),
});
type ProviderItem = {
  description: Label;
  candidateCategoryIds: readonly string[];
};
export type CategorizationProvider = (
  batch: readonly ProviderItem[],
  signal: AbortSignal,
) => Promise<unknown>;
type ProviderInput = {
  description: string;
  candidateCategoryIds: readonly string[];
  unresolved: boolean;
};
type Config = {
  enabled: boolean;
  workspaceRequests: number;
  globalRequests: number;
  maxBatch: number;
  timeoutMs: number;
};
export const providerDefaults: Config = {
  enabled: false,
  workspaceRequests: 20,
  globalRequests: 100,
  maxBatch: 20,
  timeoutMs: 2000,
};

export function createProviderGateway(
  provider?: CategorizationProvider,
  overrides: Partial<Config> = {},
) {
  const config = { ...providerDefaults, ...overrides };
  const workspaceUsage = new Map<string, number>();
  let total = 0;
  let bucket = Math.floor(Date.now() / 60_000);
  function resetUsage() {
    const minute = Math.floor(Date.now() / 60_000);
    if (minute === bucket) return;
    bucket = minute;
    workspaceUsage.clear();
    total = 0;
  }
  return {
    usage(workspace: string) {
      resetUsage();
      return {
        workspaceRequests: workspaceUsage.get(workspace) ?? 0,
        globalRequests: total,
      };
    },
    async suggest(
      workspace: string,
      items: readonly ProviderInput[],
      allowed: ReadonlySet<string>,
      workspaceConsent = false,
    ) {
      if (!config.enabled || !workspaceConsent || !provider) return [];
      resetUsage();
      const count = workspaceUsage.get(workspace) ?? 0;
      if (count >= config.workspaceRequests || total >= config.globalRequests)
        return [];

      const unique = new Map<string, ProviderItem>();
      const maxBatch = Math.max(0, Math.min(config.maxBatch, 20));
      for (const item of items) {
        if (!item.unresolved || !catalog.has(item.description)) continue;
        const candidates = [
          ...new Set(item.candidateCategoryIds.filter((id) => allowed.has(id))),
        ]
          .sort()
          .slice(0, maxCandidates);
        if (!candidates.length) continue;
        if (unique.size >= maxBatch) break;
        unique.set(JSON.stringify([item.description, candidates]), {
          description: item.description as Label,
          candidateCategoryIds: candidates,
        });
      }
      const batch = [...unique.values()];
      if (!batch.length) return [];
      workspaceUsage.set(workspace, count + 1);
      total++;
      const controller = new AbortController();
      let timer: NodeJS.Timeout | undefined;
      try {
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => {
              controller.abort();
              reject(new Error("Provider deadline reached."));
            },
            Math.max(1, Math.min(config.timeoutMs, 5000)),
          );
        });
        const response = await Promise.race([
          provider(batch, controller.signal),
          timeout,
        ]);
        const parsed = z
          .array(resultSchema)
          .max(batch.length)
          .safeParse(response);
        if (
          !parsed.success ||
          new Set(parsed.data.map(({ index }) => index)).size !==
            parsed.data.length
        )
          return [];
        if (
          parsed.data.some(
            ({ index, categoryId }) =>
              !batch[index] ||
              (categoryId !== null &&
                !batch[index].candidateCategoryIds.includes(categoryId)),
          )
        )
          return [];
        return parsed.data.map((result) => ({
          item: batch[result.index]!,
          ...result,
        }));
      } catch {
        return [];
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

// A deterministic contract double for fictional fixtures. It is never
// registered as a live provider and returns no "AI" label.
export const mockCategorizationProvider: CategorizationProvider = async (
  items,
) =>
  items.map((item, index) => ({
    index,
    categoryId:
      item.candidateCategoryIds.length === 1
        ? item.candidateCategoryIds[0]!
        : null,
    explanation:
      item.candidateCategoryIds.length === 1
        ? "Fixture with one eligible category."
        : "Fixture abstains.",
  }));
