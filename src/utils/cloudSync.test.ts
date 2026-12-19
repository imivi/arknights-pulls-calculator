import { beforeEach, describe, expect, test, vi } from "vitest"

vi.hoisted(() => {
    const store = new Map<string, string>()
    const localStorageMock = {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
            store.set(key, value)
        },
        removeItem: (key: string) => {
            store.delete(key)
        },
        clear: () => {
            store.clear()
        },
        get length() {
            return store.size
        },
        key: (index: number) => Array.from(store.keys())[index] ?? null,
    }

    if (typeof globalThis.localStorage === "undefined") {
        Object.defineProperty(globalThis, "localStorage", {
            value: localStorageMock,
            configurable: true,
        })
    }

    if (typeof globalThis.window === "undefined") {
        Object.defineProperty(globalThis, "window", {
            value: {
                innerWidth: 1024,
                matchMedia: () => ({ matches: false }),
                location: { origin: "https://example.com", pathname: "/", search: "", hash: "" },
                history: { replaceState: () => {} },
            },
            configurable: true,
        })
    }
})

import { useCertsPerDayStore } from "../stores/useCertsPerDayStore"
import { useClearedRerunsStore } from "../stores/useClearedRerunsStore"
import { useDarkModeStore } from "../stores/useDarkModeStore"
import { useDayClearedStore } from "../stores/useDayClearedStore"
import { useFarmingStore } from "../stores/useFarmingStore"
import { useFeedbackStore } from "../stores/useFeedbackStore"
import { useResourceAdjustmentsStore } from "../stores/useResourceAdjustmentsStore"
import { useShowDailyResourceChangeStore } from "../stores/useShowDailyResourceChangeStore"
import { useShowResourcesStore } from "../stores/useShowResourcesStore"
import { useSpendablePullsStore } from "../stores/useSpendablePullsStore"
import { useSpendOpStore } from "../stores/useSpendOpStore"
import { useStartingResourcesStore } from "../stores/useStartingResourcesStore"
import { applyRemoteState, serializeAllStores } from "./cloudSync"
import { deriveStorageId, generateSyncCode, normalizeSyncCode, WORDLIST } from "./syncStorage"

describe("syncStorage", () => {
    test("WORDLIST has 256 unique lowercase words", () => {
        expect(WORDLIST.length).toBe(256)
        expect(new Set(WORDLIST).size).toBe(256)
        for (const word of WORDLIST) {
            expect(word).toMatch(/^[a-z]+$/)
        }
    })

    test("generateSyncCode produces 5 hyphenated words from WORDLIST", () => {
        const code = generateSyncCode()
        const parts = code.split("-")
        expect(parts).toHaveLength(5)
        for (const part of parts) {
            expect(WORDLIST).toContain(part)
        }
    })

    test("normalizeSyncCode and deriveStorageId are deterministic and case/whitespace invariant", async () => {
        expect(normalizeSyncCode("  Amber  Falcon\tRiver  Quartz Cedar ")).toBe(
            "amber-falcon-river-quartz-cedar",
        )
        const id1 = await deriveStorageId("amber-falcon-river-quartz-cedar")
        const id2 = await deriveStorageId("  AMBER  falcon\nRIVER quartz CEDAR  ")
        expect(id1).toMatch(/^[a-f0-9]{64}$/)
        expect(id1).toBe(id2)
    })
})

describe("cloudSync store serialization and hydration", () => {
    beforeEach(() => {
        useStartingResourcesStore.setState({
            startingResources: { orundum: 0, tickets: 0, op: 0, certs: 0 },
            monthlyCard: false,
        })
        useSpendablePullsStore.setState({ spendablePulls: {} })
        useResourceAdjustmentsStore.setState({ resourceAdjustments: {} })
        useClearedRerunsStore.setState({ clearedReruns: [] })
        useDayClearedStore.setState({ dayCleared: null })
        useCertsPerDayStore.setState({ certsPerDay: 1.5 })
        useFarmingStore.setState({ orundumPerDay: 0, everyday: false })
        useSpendOpStore.setState({ spendOp: true })
        useFeedbackStore.setState({ feedbackSecret: null, lastSeenByTicket: {} })

        useDarkModeStore.setState({ darkMode: true })
        useShowResourcesStore.setState({ showResources: false })
        useShowDailyResourceChangeStore.setState({ showDailyResourceChange: true })
    })

    test("round-trips all 8 synced stores without touching device-local stores", () => {
        const samplePayload = JSON.stringify({
            version: 1,
            startingResources: { orundum: 18000, tickets: 25, op: 60, certs: 258 },
            monthlyCard: true,
            spendablePulls: { "2026-08-01": 120 },
            resourceAdjustments: {
                "2026-07-16:op": { amount: -18, description: "skin purchase" },
            },
            clearedReruns: ["event_a", "event_b"],
            dayCleared: "2026-05-01",
            certsPerDay: 2.2,
            orundumPerDay: 100,
            everyday: true,
            spendOp: false,
            // Extra fields (even if injected) must not mutate device-local stores
            darkMode: false,
            showResources: true,
            showDailyResourceChange: false,
        })

        applyRemoteState(samplePayload)

        expect(useStartingResourcesStore.getState().startingResources).toEqual({
            orundum: 18000,
            tickets: 25,
            op: 60,
            certs: 258,
        })
        expect(useStartingResourcesStore.getState().monthlyCard).toBe(true)
        expect(useSpendablePullsStore.getState().spendablePulls).toEqual({ "2026-08-01": 120 })
        expect(useResourceAdjustmentsStore.getState().resourceAdjustments).toEqual({
            "2026-07-16:op": { amount: -18, description: "skin purchase" },
        })
        expect(useClearedRerunsStore.getState().clearedReruns).toEqual(["event_a", "event_b"])
        expect(useDayClearedStore.getState().dayCleared).toBe("2026-05-01")
        expect(useCertsPerDayStore.getState().certsPerDay).toBe(2.2)
        expect(useFarmingStore.getState().orundumPerDay).toBe(100)
        expect(useFarmingStore.getState().everyday).toBe(true)
        expect(useSpendOpStore.getState().spendOp).toBe(false)

        // Device-local stores remain untouched
        expect(useDarkModeStore.getState().darkMode).toBe(true)
        expect(useShowResourcesStore.getState().showResources).toBe(false)
        expect(useShowDailyResourceChangeStore.getState().showDailyResourceChange).toBe(true)

        // Serialized payload re-emits the 8 synced stores accurately
        const reserialized = JSON.parse(serializeAllStores())
        expect(reserialized).toEqual({
            version: 1,
            startingResources: { orundum: 18000, tickets: 25, op: 60, certs: 258 },
            monthlyCard: true,
            spendablePulls: { "2026-08-01": 120 },
            resourceAdjustments: {
                "2026-07-16:op": { amount: -18, description: "skin purchase" },
            },
            clearedReruns: ["event_a", "event_b"],
            dayCleared: "2026-05-01",
            certsPerDay: 2.2,
            orundumPerDay: 100,
            everyday: true,
            spendOp: false,
            feedbackSecret: null,
        })
    })

    test("applyRemoteState rejects invalid JSON or schema mismatches", () => {
        expect(() => applyRemoteState("not json")).toThrow()
        expect(() => applyRemoteState(JSON.stringify({ version: 2 }))).toThrow()
        expect(() =>
            applyRemoteState(JSON.stringify({ version: 1, certsPerDay: "not-a-number" })),
        ).toThrow()
    })
})
