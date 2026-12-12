import { create } from "zustand";
import { persist } from "zustand/middleware";


type Store = {
    spendablePulls: Record<string, number>
    setSpendablePulls: (pullsSpent: Record<string, number>) => void
}

/**
 * Persisted Zustand store that handles the user-defined pulls to spend for any given day.
 *
 * Maps date strings (e.g. `"2026-07-16"`) to the number of pulls allocated for that day.
 * it's used in the calculation pipeline as `maxPullsToSpend`
 * to deduct planned pulls from future resource totals.
 */
export const useSpendablePullsStore = create(persist<Store>((set) => ({
    spendablePulls: {},
    setSpendablePulls: (spendablePulls) => set({ spendablePulls }),
}),
    { name: "spendable_pulls" },
))
