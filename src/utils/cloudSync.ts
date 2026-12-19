import { z } from "zod"
import { useCertsPerDayStore } from "../stores/useCertsPerDayStore"
import { useClearedRerunsStore } from "../stores/useClearedRerunsStore"
import { useDayClearedStore } from "../stores/useDayClearedStore"
import { useFarmingStore } from "../stores/useFarmingStore"
import { useFeedbackStore } from "../stores/useFeedbackStore"
import { useResourceAdjustmentsStore } from "../stores/useResourceAdjustmentsStore"
import { useSpendablePullsStore } from "../stores/useSpendablePullsStore"
import { useSpendOpStore } from "../stores/useSpendOpStore"
import { useStartingResourcesStore } from "../stores/useStartingResourcesStore"
import { useSyncStore } from "../stores/useSyncStore"
import {
    generateSyncCode,
    normalizeSyncCode,
    pullFromCloud,
    pushToCloud,
} from "./syncStorage"

const SYNC_DEBOUNCE_MS = 1000
const HASH_PREFIX = "#sync="

const syncPayloadSchema = z.object({
    version: z.literal(1),
    startingResources: z
        .object({
            orundum: z.number(),
            tickets: z.number(),
            op: z.number(),
            certs: z.number(),
        })
        .optional(),
    monthlyCard: z.boolean().optional(),
    spendablePulls: z.record(z.string(), z.number()).optional(),
    resourceAdjustments: z
        .record(
            z.string(),
            z.object({
                amount: z.number(),
                description: z.string(),
            }),
        )
        .optional(),
    clearedReruns: z.array(z.string()).optional(),
    dayCleared: z.string().nullable().optional(),
    certsPerDay: z.number().optional(),
    orundumPerDay: z.number().optional(),
    everyday: z.boolean().optional(),
    spendOp: z.boolean().optional(),
    feedbackSecret: z.string().nullable().optional(),
})

let syncTimeout: ReturnType<typeof setTimeout> | undefined
let isApplyingRemote = false
let initialized = false

function clearPendingPush() {
    if (syncTimeout !== undefined) {
        clearTimeout(syncTimeout)
        syncTimeout = undefined
    }
}

export function serializeAllStores(): string {
    const startingState = useStartingResourcesStore.getState()
    const { spendablePulls } = useSpendablePullsStore.getState()
    const { resourceAdjustments } = useResourceAdjustmentsStore.getState()
    const { clearedReruns } = useClearedRerunsStore.getState()
    const { dayCleared } = useDayClearedStore.getState()
    const { certsPerDay } = useCertsPerDayStore.getState()
    const { orundumPerDay, everyday } = useFarmingStore.getState()
    const { spendOp } = useSpendOpStore.getState()
    const { feedbackSecret } = useFeedbackStore.getState()

    return JSON.stringify({
        version: 1,
        startingResources: startingState.startingResources,
        monthlyCard: startingState.monthlyCard,
        spendablePulls,
        resourceAdjustments,
        clearedReruns,
        dayCleared,
        certsPerDay,
        orundumPerDay,
        everyday,
        spendOp,
        feedbackSecret,
    })
}

export function applyRemoteState(rawJson: string): void {
    const parsed = syncPayloadSchema.parse(JSON.parse(rawJson))

    isApplyingRemote = true
    try {
        if (parsed.startingResources !== undefined || parsed.monthlyCard !== undefined) {
            useStartingResourcesStore.setState((state) => ({
                startingResources: parsed.startingResources ?? state.startingResources,
                monthlyCard: parsed.monthlyCard ?? state.monthlyCard,
            }))
        }
        if (parsed.spendablePulls !== undefined) {
            useSpendablePullsStore.setState({ spendablePulls: parsed.spendablePulls })
        }
        if (parsed.resourceAdjustments !== undefined) {
            useResourceAdjustmentsStore.setState({ resourceAdjustments: parsed.resourceAdjustments })
        }
        if (parsed.clearedReruns !== undefined) {
            useClearedRerunsStore.setState({ clearedReruns: parsed.clearedReruns })
        }
        if (parsed.dayCleared !== undefined) {
            useDayClearedStore.setState({ dayCleared: parsed.dayCleared })
        }
        if (parsed.certsPerDay !== undefined) {
            useCertsPerDayStore.setState({ certsPerDay: parsed.certsPerDay })
        }
        if (parsed.orundumPerDay !== undefined || parsed.everyday !== undefined) {
            useFarmingStore.setState((state) => ({
                orundumPerDay: parsed.orundumPerDay ?? state.orundumPerDay,
                everyday: parsed.everyday ?? state.everyday,
            }))
        }
        if (parsed.spendOp !== undefined) {
            useSpendOpStore.setState({ spendOp: parsed.spendOp })
        }
        if (typeof parsed.feedbackSecret === "string" && parsed.feedbackSecret.length > 0) {
            useFeedbackStore.setState({ feedbackSecret: parsed.feedbackSecret })
        }
    } finally {
        isApplyingRemote = false
    }
}

export async function syncUp(syncCode: string): Promise<boolean> {
    const { setSyncStatus, markSynced } = useSyncStore.getState()
    setSyncStatus("syncing")
    try {
        await pushToCloud(syncCode, serializeAllStores())
        markSynced()
        return true
    } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to upload sync data."
        setSyncStatus("error", message)
        return false
    }
}

export async function syncDown(syncCode: string): Promise<boolean> {
    const { setSyncStatus, markSynced } = useSyncStore.getState()
    setSyncStatus("syncing")
    try {
        const raw = await pullFromCloud(syncCode)
        if (raw === null) {
            setSyncStatus("error", "No cloud data found for this passphrase.")
            return false
        }
        applyRemoteState(raw)
        markSynced()
        return true
    } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to download sync data."
        setSyncStatus("error", message)
        return false
    }
}

export async function enableSync(): Promise<boolean> {
    clearPendingPush()
    const code = generateSyncCode()
    useSyncStore.getState().setSyncCode(code)

    const ok = await syncUp(code)
    if (!ok) {
        useSyncStore.getState().setSyncCode(null)
    }
    return ok
}

export async function linkDevice(rawCode: string): Promise<boolean> {
    const code = normalizeSyncCode(rawCode)
    if (!code) {
        useSyncStore.getState().setSyncStatus("error", "Please enter a sync passphrase.")
        return false
    }

    clearPendingPush()
    const ok = await syncDown(code)
    if (ok) {
        useSyncStore.getState().setSyncCode(code)
    }
    return ok
}

export async function syncNow(): Promise<boolean> {
    clearPendingPush()
    const { syncCode } = useSyncStore.getState()
    if (!syncCode) return false
    return syncDown(syncCode)
}

export function disableSync(): void {
    clearPendingPush()
    const { setSyncCode, setSyncStatus } = useSyncStore.getState()
    setSyncCode(null)
    setSyncStatus("idle", null)
}

export function buildSyncLink(syncCode: string): string {
    return `${window.location.origin}${window.location.pathname}${HASH_PREFIX}${encodeURIComponent(syncCode)}`
}

export function initCloudSync(): void {
    if (initialized) return
    initialized = true

    const schedulePush = () => {
        const { syncCode } = useSyncStore.getState()
        if (!syncCode || isApplyingRemote) return

        clearPendingPush()
        syncTimeout = setTimeout(() => {
            syncTimeout = undefined
            const latestCode = useSyncStore.getState().syncCode
            if (latestCode && !isApplyingRemote) {
                void syncUp(latestCode)
            }
        }, SYNC_DEBOUNCE_MS)
    }

    useStartingResourcesStore.subscribe(schedulePush)
    useSpendablePullsStore.subscribe(schedulePush)
    useResourceAdjustmentsStore.subscribe(schedulePush)
    useClearedRerunsStore.subscribe(schedulePush)
    useDayClearedStore.subscribe(schedulePush)
    useCertsPerDayStore.subscribe(schedulePush)
    useFarmingStore.subscribe(schedulePush)
    useSpendOpStore.subscribe(schedulePush)
    useFeedbackStore.subscribe((state, prev) => {
        if (state.feedbackSecret !== prev.feedbackSecret) {
            schedulePush()
        }
    })

    const hash = window.location.hash
    if (hash.startsWith(HASH_PREFIX)) {
        const rawCode = decodeURIComponent(hash.slice(HASH_PREFIX.length))
        window.history.replaceState(null, "", window.location.pathname + window.location.search)
        if (rawCode.trim()) {
            void linkDevice(rawCode)
            return
        }
    }

    const { syncCode } = useSyncStore.getState()
    if (syncCode) {
        void syncDown(syncCode)
    }
}
