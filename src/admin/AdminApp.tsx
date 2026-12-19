import s from "./AdminApp.module.scss"

import { FormEvent, useState } from "react"
import { FaPaperPlane, FaSignOutAlt, FaSync, FaTicketAlt, FaTrash } from "react-icons/fa"
import Button from "../components/Button"
import { useDarkModeStore } from "../stores/useDarkModeStore"
import {
    adminDeleteTicket,
    adminGetTicket,
    adminListTickets,
    adminReplyToTicket,
    AdminTicketSummary,
    AdminTicketThread,
} from "../utils/feedbackApi"
import { isSyncConfigured } from "../utils/syncStorage"

export default function AdminApp() {
    const { darkMode } = useDarkModeStore()

    // Token is kept strictly in memory (never written to localStorage/sessionStorage).
    const [adminToken, setAdminToken] = useState<string | null>(null)
    const [tokenInput, setTokenInput] = useState("")
    const [tickets, setTickets] = useState<AdminTicketSummary[]>([])
    const [selectedThread, setSelectedThread] = useState<AdminTicketThread | null>(null)
    const [replyBody, setReplyBody] = useState("")
    const [loading, setLoading] = useState(false)
    const [submitting, setSubmitting] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const configured = isSyncConfigured()

    async function loadTickets(token: string) {
        setLoading(true)
        setError(null)
        try {
            const list = await adminListTickets(token)
            setTickets(list)
            return list
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to load tickets.")
            return null
        } finally {
            setLoading(false)
        }
    }

    async function handleLogin(e: FormEvent) {
        e.preventDefault()
        const candidate = tokenInput.trim()
        if (!candidate || loading) return

        const list = await loadTickets(candidate)
        if (list !== null) {
            setAdminToken(candidate)
            setTokenInput("")
            if (list.length > 0) {
                void openThread(candidate, list[0].id)
            }
        }
    }

    async function openThread(token: string, ticketId: string) {
        setError(null)
        try {
            const thread = await adminGetTicket(token, ticketId)
            setSelectedThread(thread)
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to load thread.")
        }
    }

    async function handleReply(e: FormEvent) {
        e.preventDefault()
        if (!adminToken || !selectedThread) return
        const trimmed = replyBody.trim()
        if (!trimmed || submitting) return

        setSubmitting(true)
        setError(null)
        try {
            const msg = await adminReplyToTicket(adminToken, selectedThread.ticket.id, trimmed)
            setReplyBody("")
            setSelectedThread({
                ticket: { ...selectedThread.ticket, updated_at: msg.created_at },
                messages: [...selectedThread.messages, msg],
            })
            await loadTickets(adminToken)
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to send reply.")
        } finally {
            setSubmitting(false)
        }
    }

    async function handleDelete(ticketId: string) {
        if (!adminToken) return
        if (!window.confirm("Delete this ticket and all its messages permanently?")) return

        setError(null)
        try {
            await adminDeleteTicket(adminToken, ticketId)
            if (selectedThread?.ticket.id === ticketId) {
                setSelectedThread(null)
            }
            await loadTickets(adminToken)
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to delete ticket.")
        }
    }

    function handleSignOut() {
        setAdminToken(null)
        setTickets([])
        setSelectedThread(null)
        setReplyBody("")
        setError(null)
    }

    return (
        <main className={s.Page} data-dark={darkMode}>
            {!adminToken ? (
                <form className={s.LoginCard} onSubmit={handleLogin}>
                    <h1>Feedback Admin</h1>
                    {!configured && (
                        <div className={s.ErrorBox}>
                            API URL is not configured (<code>VITE_SYNC_API_URL</code>).
                        </div>
                    )}
                    {error && <div className={s.ErrorBox}>{error}</div>}
                    <input
                        type="text"
                        name="username"
                        value="admin"
                        readOnly
                        autoComplete="username"
                        tabIndex={-1}
                        className={s.srOnly}
                        aria-hidden="true"
                    />
                    <label>
                        <div>Admin Token</div>
                        <input
                            type="password"
                            name="password"
                            autoComplete="current-password"
                            className={s.Input}
                            value={tokenInput}
                            onChange={(e) => setTokenInput(e.target.value)}
                            disabled={!configured || loading}
                            required
                        />
                    </label>
                    <Button type="submit" disabled={!configured || loading || !tokenInput.trim()}>
                        <span>{loading ? "Signing in..." : "Sign in"}</span>
                    </Button>
                </form>
            ) : (
                <div className={s.Container}>
                    <header className={s.TopBar}>
                        <h1>
                            <FaTicketAlt size={18} />
                            <span>Feedback Tickets ({tickets.length})</span>
                        </h1>
                        <div className={s.Actions}>
                            <Button
                                type="button"
                                disabled={loading}
                                onClick={() => void loadTickets(adminToken)}
                            >
                                <span className={s.BtnInner}>
                                    <FaSync size={12} />
                                    <span>{loading ? "Refreshing..." : "Refresh"}</span>
                                </span>
                            </Button>
                            <Button type="button" onClick={handleSignOut}>
                                <span className={s.BtnInner}>
                                    <FaSignOutAlt size={12} />
                                    <span>Sign out</span>
                                </span>
                            </Button>
                        </div>
                    </header>

                    {error && <div className={s.ErrorBox}>{error}</div>}

                    {tickets.length === 0 ? (
                        <div className={s.Empty}>No feedback tickets yet.</div>
                    ) : (
                        <div className={s.Layout}>
                            <div className={s.ListPane}>
                                {tickets.map((t) => (
                                    <button
                                        key={t.id}
                                        type="button"
                                        className={s.TicketRow}
                                        data-selected={selectedThread?.ticket.id === t.id}
                                        onClick={() => void openThread(adminToken, t.id)}
                                    >
                                        <div className={s.TicketHeader}>
                                            <strong>User #{t.user_alias}</strong>
                                            {t.last_author === "user" && (
                                                <span className={s.NeedsReplyBadge}>Needs reply</span>
                                            )}
                                        </div>
                                        <div className={s.Preview}>{t.preview}</div>
                                        <div className={s.TicketHeader}>
                                            <span>{t.message_count} msg{t.message_count === 1 ? "" : "s"}</span>
                                            <span>{new Date(t.updated_at).toLocaleString()}</span>
                                        </div>
                                    </button>
                                ))}
                            </div>

                            <div className={s.DetailPane}>
                                {selectedThread ? (
                                    <>
                                        <div className={s.DetailHeader}>
                                            <div>
                                                <strong>User #{selectedThread.ticket.user_alias}</strong>
                                                <div style={{ fontSize: "0.78rem", opacity: 0.7 }}>
                                                    Ticket {selectedThread.ticket.id}
                                                </div>
                                            </div>
                                            <Button
                                                type="button"
                                                onClick={() => void handleDelete(selectedThread.ticket.id)}
                                            >
                                                <span className={s.BtnInner}>
                                                    <FaTrash size={12} />
                                                    <span>Delete ticket</span>
                                                </span>
                                            </Button>
                                        </div>

                                        <div className={s.Messages}>
                                            {selectedThread.messages.map((msg) => (
                                                <div
                                                    key={msg.id}
                                                    className={s.Bubble}
                                                    data-author={msg.author}
                                                >
                                                    <div className={s.BubbleHeader}>
                                                        <strong>
                                                            {msg.author === "admin"
                                                                ? "You (Developer)"
                                                                : `User #${selectedThread.ticket.user_alias}`}
                                                        </strong>
                                                        <span>
                                                            {new Date(msg.created_at).toLocaleString()}
                                                        </span>
                                                    </div>
                                                    <div>{msg.body}</div>
                                                </div>
                                            ))}
                                        </div>

                                        <form onSubmit={handleReply} style={{ display: "grid", gap: "0.5rem" }}>
                                            <textarea
                                                className={s.Textarea}
                                                placeholder="Write a reply..."
                                                maxLength={2000}
                                                value={replyBody}
                                                onChange={(e) => setReplyBody(e.target.value)}
                                                disabled={submitting}
                                            />
                                            <div>
                                                <Button
                                                    type="submit"
                                                    disabled={submitting || !replyBody.trim()}
                                                >
                                                    <span className={s.BtnInner}>
                                                        <FaPaperPlane size={12} />
                                                        <span>{submitting ? "Sending..." : "Send reply"}</span>
                                                    </span>
                                                </Button>
                                            </div>
                                        </form>
                                    </>
                                ) : (
                                    <div className={s.Empty}>Select a ticket to view the thread.</div>
                                )}
                            </div>
                        </div>
                    )}
                </div>
            )}
        </main>
    )
}
