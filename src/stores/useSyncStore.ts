import { create } from "zustand"
import { persist } from "zustand/middleware"

export type SyncStatus = "idle" | "syncing" | "synced" | "error"

type Store = {
    syncCode: string | null
    status: SyncStatus
    lastSyncedAt: number | null
    errorMessage: string | null
    setSyncCode: (syncCode: string | null) => void
    setSyncStatus: (status: SyncStatus, errorMessage?: string | null) => void
    markSynced: (timestamp?: number) => void
}

/**
 * Persists the anonymous cloud sync passphrase (`syncCode`) in `localStorage`
 * while keeping transient runtime sync status in memory only.
 */
export const useSyncStore = create(
    persist<Store>(
        (set) => ({
            syncCode: null,
            status: "idle",
            lastSyncedAt: null,
            errorMessage: null,
            setSyncCode: (syncCode) => set({ syncCode }),
            setSyncStatus: (status, errorMessage = null) => set({ status, errorMessage }),
            markSynced: (timestamp) =>
                set({
                    status: "synced",
                    lastSyncedAt: timestamp ?? Date.now(),
                    errorMessage: null,
                }),
        }),
        {
            name: "cloud_sync",
            partialize: (state) => ({ syncCode: state.syncCode }) as Store,
        },
    ),
)
