import { getSyncApiUrl } from "./syncStorage"

export type MessageAuthor = "user" | "admin"

export interface TicketSummary {
    id: string
    preview: string
    message_count: number
    last_author: MessageAuthor | null
    created_at: number
    updated_at: number
}

export interface TicketMessage {
    id: number
    author: MessageAuthor
    body: string
    created_at: number
}

export interface TicketThread {
    ticket: {
        id: string
        created_at: number
        updated_at: number
    }
    messages: TicketMessage[]
}

export interface AdminTicketSummary {
    id: string
    user_alias: string
    preview: string
    message_count: number
    last_author: MessageAuthor | null
    created_at: number
    updated_at: number
}

export interface AdminTicketThread {
    ticket: {
        id: string
        user_alias: string
        created_at: number
        updated_at: number
    }
    messages: TicketMessage[]
}

function requireApiUrl(): string {
    const apiUrl = getSyncApiUrl()
    if (!apiUrl) {
        throw new Error("Feedback server URL is not configured (VITE_SYNC_API_URL).")
    }
    return apiUrl
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
    const apiUrl = requireApiUrl()
    const res = await fetch(`${apiUrl}${path}`, init)
    if (!res.ok) {
        const text = await res.text().catch(() => "")
        const err = new Error(text || `Request failed (${res.status})`) as Error & { status?: number }
        err.status = res.status
        throw err
    }
    return res.json() as Promise<T>
}

export async function listTickets(secret: string): Promise<TicketSummary[]> {
    const data = await requestJson<{ tickets: TicketSummary[] }>("/tickets", {
        headers: { "X-Feedback-Token": secret },
    })
    return data.tickets
}

export async function createTicket(
    secret: string,
    body: string,
    website?: string,
): Promise<{ id: string; created_at: number; updated_at: number }> {
    return requestJson("/tickets", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "X-Feedback-Token": secret,
        },
        body: JSON.stringify({ body, website }),
    })
}

export async function getTicketThread(secret: string, ticketId: string): Promise<TicketThread> {
    return requestJson(`/tickets/${encodeURIComponent(ticketId)}`, {
        headers: { "X-Feedback-Token": secret },
    })
}

export async function replyToTicket(
    secret: string,
    ticketId: string,
    body: string,
): Promise<TicketMessage> {
    return requestJson(`/tickets/${encodeURIComponent(ticketId)}/messages`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "X-Feedback-Token": secret,
        },
        body: JSON.stringify({ body }),
    })
}

export async function adminListTickets(token: string): Promise<AdminTicketSummary[]> {
    const data = await requestJson<{ tickets: AdminTicketSummary[] }>("/admin/tickets", {
        headers: { Authorization: `Bearer ${token}` },
    })
    return data.tickets
}

export async function adminGetTicket(token: string, ticketId: string): Promise<AdminTicketThread> {
    return requestJson(`/admin/tickets/${encodeURIComponent(ticketId)}`, {
        headers: { Authorization: `Bearer ${token}` },
    })
}

export async function adminReplyToTicket(
    token: string,
    ticketId: string,
    body: string,
): Promise<TicketMessage> {
    return requestJson(`/admin/tickets/${encodeURIComponent(ticketId)}/messages`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ body }),
    })
}

export async function adminDeleteTicket(token: string, ticketId: string): Promise<void> {
    await requestJson<{ ok: boolean }>(`/admin/tickets/${encodeURIComponent(ticketId)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
    })
}
