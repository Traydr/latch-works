import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invalidateLibraryContent } from "../library/library-queries";
import {
  cancelAllRunningSyncRuns,
  cancelCleanupJob,
  cancelSyncRun,
  createGatherBoxToken,
  deleteFolders,
  deleteGatherBoxToken,
  getCleanupJobStatus,
  getGatherBoxTokens,
  getManagementOverview,
  getSyncRunHistory,
  purgeDeletedShutterSources,
  purgeSoftDeletedItems,
  wipeLibrary,
} from "./management-service";

const managementKeys = {
  all: ["management"] as const,
  cleanupJob: (jobId: string) => [...managementKeys.all, "cleanup-job", jobId] as const,
  gatherBoxTokens: () => [...managementKeys.all, "gather-box-tokens"] as const,
  overview: () => [...managementKeys.all, "overview"] as const,
  syncHistory: () => [...managementKeys.all, "sync-history"] as const,
};

export function useManagementOverviewQuery() {
  return useQuery({
    queryKey: managementKeys.overview(),
    queryFn: () => getManagementOverview(),
    refetchInterval: (query) => {
      const overview = query.state.data;

      if (overview?.activeCleanupJob || (overview?.runningSyncRuns.length ?? 0) > 0) {
        return 3_000;
      }

      return false;
    },
  });
}

export function useSyncRunHistoryQuery(enabled = true) {
  return useQuery({
    enabled,
    queryKey: managementKeys.syncHistory(),
    queryFn: () => getSyncRunHistory(),
    refetchInterval: (query) => {
      const runs = query.state.data;

      if (runs?.some((run) => run.status === "running")) {
        return 5_000;
      }

      return false;
    },
  });
}

export function useCleanupJobStatusQuery(jobId: string | null) {
  return useQuery({
    enabled: Boolean(jobId),
    queryKey: managementKeys.cleanupJob(jobId ?? "none"),
    queryFn: () => getCleanupJobStatus({ data: { jobId: jobId ?? "" } }),
    refetchInterval: (query) => {
      const status = query.state.data?.status;

      if (status === "pending" || status === "running") {
        return 2_000;
      }

      return false;
    },
  });
}

export function useCancelCleanupJobMutation() {
  const invalidate = useInvalidateManagement();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (jobId: string) => cancelCleanupJob({ data: { jobId } }),
    onSuccess: (_result, jobId) => {
      void invalidate();
      void queryClient.invalidateQueries({ queryKey: managementKeys.cleanupJob(jobId) });
    },
  });
}

function useInvalidateManagement() {
  const queryClient = useQueryClient();

  return () => queryClient.invalidateQueries({ queryKey: managementKeys.all });
}

export function useDeleteFoldersMutation() {
  const invalidate = useInvalidateManagement();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (folderPaths: string[]) => deleteFolders({ data: { folderPaths } }),
    onSuccess: () => {
      void invalidate();
      void invalidateLibraryContent(queryClient);
    },
  });
}

export function useCancelSyncRunMutation() {
  const invalidate = useInvalidateManagement();

  return useMutation({
    mutationFn: (syncRunId: string) => cancelSyncRun({ data: { syncRunId } }),
    onSuccess: () => {
      void invalidate();
    },
  });
}

export function useCancelAllRunningSyncRunsMutation() {
  const invalidate = useInvalidateManagement();

  return useMutation({
    mutationFn: () => cancelAllRunningSyncRuns(),
    onSuccess: () => {
      void invalidate();
    },
  });
}

export function useWipeLibraryMutation() {
  const invalidate = useInvalidateManagement();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: { confirmation: string; syncToken: string }) =>
      wipeLibrary({ data: input }),
    onSuccess: () => {
      void invalidate();
      void invalidateLibraryContent(queryClient);
    },
  });
}

export function usePurgeSoftDeletedItemsMutation() {
  const invalidate = useInvalidateManagement();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => purgeSoftDeletedItems(),
    onSuccess: () => {
      void invalidate();
      void invalidateLibraryContent(queryClient);
    },
  });
}

export function usePurgeDeletedShutterSourcesMutation() {
  const invalidate = useInvalidateManagement();

  return useMutation({
    mutationFn: () => purgeDeletedShutterSources(),
    onSuccess: () => {
      void invalidate();
    },
  });
}

export function useGatherBoxTokensQuery() {
  return useQuery({
    queryKey: managementKeys.gatherBoxTokens(),
    queryFn: () => getGatherBoxTokens(),
  });
}

export function useCreateGatherBoxTokenMutation() {
  const invalidate = useInvalidateManagement();

  return useMutation({
    mutationFn: (name: string) => createGatherBoxToken({ data: { name } }),
    onSuccess: () => {
      void invalidate();
    },
  });
}

export function useDeleteGatherBoxTokenMutation() {
  const invalidate = useInvalidateManagement();

  return useMutation({
    mutationFn: (id: string) => deleteGatherBoxToken({ data: { id } }),
    onSuccess: () => {
      void invalidate();
    },
  });
}
