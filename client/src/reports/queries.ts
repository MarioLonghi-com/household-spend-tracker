import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { Household } from "../lib/types";
import type { DashboardTiles, ReportAsk, ReportCatalogue, ReportResult, SavedReport } from "./types";

export function reportsPath(household: Household, tail: string): string {
  return `/households/${household.id}/reports/${tail}`;
}

/** What can be asked. The same for as long as this version of the app runs. */
export function useCatalogue(household: Household) {
  return useQuery({
    queryKey: ["report-catalogue", household.id],
    queryFn: () => api.get<ReportCatalogue>(reportsPath(household, "catalogue")),
  });
}

export function useSavedReports(household: Household) {
  return useQuery({
    queryKey: ["saved-reports", household.id],
    queryFn: () => api.get<SavedReport[]>(reportsPath(household, "saved")),
  });
}

export function useDashboard(household: Household) {
  return useQuery({
    queryKey: ["report-dashboard", household.id],
    queryFn: () => api.get<DashboardTiles>(reportsPath(household, "dashboard")),
  });
}

/** Figures for these reports, all in one request and off one reading of the ledger. */
export function useRun(household: Household, asks: ReportAsk[]) {
  return useQuery({
    queryKey: ["report-run", household.id, asks],
    queryFn: async () =>
      (await api.post<{ results: ReportResult[] }>(reportsPath(household, "run"), { reports: asks })).results,
    enabled: asks.length > 0,
    // The last answer stays up while the next is fetched: a builder that blanked
    // at every setting would be a builder nobody could compare two settings in.
    placeholderData: (was) => was,
  });
}
