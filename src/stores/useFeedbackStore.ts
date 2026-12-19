import { create } from "zustand"
import { persist } from "zustand/middleware"

type Store = {
    feedbackSecret: string | null
    lastSeenByTicket: Record<string, number>
    ensureFeedbackSecret: () => string
    setFeedbackSecret: (feedbackSecret: string | null) => void
    markTicketSeen: (ticketId: string, timestamp: number) => void
}

function generateFeedbackSecret(): string {
    const bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
}

/**
 * Persists the anonymous 128-bit feedback capability token (`feedbackSecret`)
 * and per-ticket read timestamps in `localStorage` under `"feedback_tickets"`.
 */
export const useFeedbackStore = create(
    persist<Store>(
        (set, get) => ({
            feedbackSecret: null,
            lastSeenByTicket: {},
            ensureFeedbackSecret: () => {
                const existing = get().feedbackSecret
                if (existing) return existing
                const created = generateFeedbackSecret()
                set({ feedbackSecret: created })
                return created
            },
            setFeedbackSecret: (feedbackSecret) => set({ feedbackSecret }),
            markTicketSeen: (ticketId, timestamp) =>
                set((state) => ({
                    lastSeenByTicket: {
                        ...state.lastSeenByTicket,
                        [ticketId]: Math.max(state.lastSeenByTicket[ticketId] ?? 0, timestamp),
                    },
                })),
        }),
        {
            name: "feedback_tickets",
            partialize: (state) =>
                ({
                    feedbackSecret: state.feedbackSecret,
                    lastSeenByTicket: state.lastSeenByTicket,
                }) as Store,
        },
    ),
)
