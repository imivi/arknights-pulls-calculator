import s from "./FeedbackModal.module.scss"

import { Dialog } from "radix-ui"
import { FormEvent, useCallback, useEffect, useState } from "react"
import { FaArrowLeft, FaCommentDots, FaPaperPlane, FaTimes } from "react-icons/fa"
import Button from "./Button"
import { useDarkModeStore } from "../stores/useDarkModeStore"
import { useFeedbackStore } from "../stores/useFeedbackStore"
import {
    createTicket,
    getTicketThread,
    listTickets,
    replyToTicket,
    TicketSummary,
    TicketThread,
} from "../utils/feedbackApi"
import { isSyncConfigured } from "../utils/syncStorage"

const MAX_BODY_CHARS = 2000

export default function FeedbackModal() {
    const { darkMode } = useDarkModeStore()
    const { feedbackSecret, lastSeenByTicket, ensureFeedbackSecret, markTicketSeen } =
        useFeedbackStore()

    const [open, setOpen] = useState(false)
    const [tickets, setTickets] = useState<TicketSummary[]>([])
    const [activeThread, setActiveThread] = useState<TicketThread | null>(null)
    const [messageBody, setMessageBody] = useState("")
    const [replyBody, setReplyBody] = useState("")
    const [honeypot, setHoneypot] = useState("")
    const [loading, setLoading] = useState(false)
    const [submitting, setSubmitting] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const configured = isSyncConfigured()

    const refreshTickets = useCallback(async (secret: string) => {
        try {
            const list = await listTickets(secret)
            setTickets(list)
        } catch {
            // Silently ignore background refresh failures; explicit actions show errors.
        }
    }, [])

    useEffect(() => {
        if (feedbackSecret && configured) {
            void refreshTickets(feedbackSecret)
        }
    }, [feedbackSecret, configured, refreshTickets])

    useEffect(() => {
        if (open && feedbackSecret && configured) {
            void refreshTickets(feedbackSecret)
        }
    }, [open, feedbackSecret, configured, refreshTickets])

    const hasUnreadReplies = tickets.some(
        (t) => t.last_author === "admin" && t.updated_at > (lastSeenByTicket[t.id] ?? 0),
    )

    async function handleCreateTicket(e: FormEvent) {
        e.preventDefault()
        const trimmed = messageBody.trim()
        if (!trimmed || submitting) return

        setSubmitting(true)
        setError(null)
        try {
            const secret = ensureFeedbackSecret()
            await createTicket(secret, trimmed, honeypot)
            setMessageBody("")
            setHoneypot("")
            const list = await listTickets(secret)
            setTickets(list)
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to send feedback.")
        } finally {
            setSubmitting(false)
        }
    }

    async function openThread(ticketId: string) {
        if (!feedbackSecret) return
        setLoading(true)
        setError(null)
        try {
            const thread = await getTicketThread(feedbackSecret, ticketId)
            setActiveThread(thread)
            markTicketSeen(ticketId, thread.ticket.updated_at)
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to load thread.")
        } finally {
            setLoading(false)
        }
    }

    async function handleReply(e: FormEvent) {
        e.preventDefault()
        if (!activeThread || !feedbackSecret) return
        const trimmed = replyBody.trim()
        if (!trimmed || submitting) return

        setSubmitting(true)
        setError(null)
        try {
            const msg = await replyToTicket(feedbackSecret, activeThread.ticket.id, trimmed)
            setReplyBody("")
            setActiveThread({
                ticket: { ...activeThread.ticket, updated_at: msg.created_at },
                messages: [...activeThread.messages, msg],
            })
            markTicketSeen(activeThread.ticket.id, msg.created_at)
            await refreshTickets(feedbackSecret)
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to send reply.")
        } finally {
            setSubmitting(false)
        }
    }

    function handleOpenChange(nextOpen: boolean) {
        setOpen(nextOpen)
        if (!nextOpen) {
            setActiveThread(null)
            setError(null)
        }
    }

    return (
        <Dialog.Root open={open} onOpenChange={handleOpenChange}>
            <Dialog.Trigger asChild>
                <button type="button" className={s.triggerButton}>
                    <FaCommentDots size={15} />
                    <span>Send feedback</span>
                    {hasUnreadReplies && (
                        <span className={s.unreadBadge}>New reply</span>
                    )}
                </button>
            </Dialog.Trigger>

            <Dialog.Portal>
                <Dialog.Overlay className={s.Overlay} />
                <Dialog.Content className={s.Content} data-dark={darkMode}>
                    <div className={s.header}>
                        <Dialog.Title className={s.title}>
                            <FaCommentDots size={17} />
                            <span>{activeThread ? "Feedback Thread" : "Feedback & Suggestions"}</span>
                        </Dialog.Title>
                        <Dialog.Close asChild>
                            <button type="button" className={s.closeBtn} aria-label="Close">
                                <FaTimes size={16} />
                            </button>
                        </Dialog.Close>
                    </div>

                    <Dialog.Description className={s.description}>
                        Send a bug report or suggestion anonymously (no account or email needed). You can check back here anytime for replies.
                        <br/>
                        Alternatively, you can{" "}
                        <a
                            href="https://github.com/imivi/arknights-pulls-calculator/issues"
                            target="_blank"
                            rel="noreferrer"
                        >
                            open an issue on GitHub
                        </a>
                        .
                    </Dialog.Description>

                    {!configured && (
                        <div className={s.notice}>
                            Feedback server URL is not configured (<code>VITE_SYNC_API_URL</code>).
                        </div>
                    )}

                    {error && <div className={s.errorBox}>{error}</div>}

                    {activeThread ? (
                        <>
                            <div>
                                <Button type="button" onClick={() => setActiveThread(null)}>
                                    <span className={s.btnInner}>
                                        <FaArrowLeft size={12} />
                                        <span>Back</span>
                                    </span>
                                </Button>
                            </div>

                            <div className={s.threadMessages}>
                                {activeThread.messages.map((msg) => (
                                    <div key={msg.id} className={s.messageBubble} data-author={msg.author}>
                                        <div className={s.messageHeader}>
                                            <strong>{msg.author === "admin" ? "Developer" : "You"}</strong>
                                            <span>{new Date(msg.created_at).toLocaleString()}</span>
                                        </div>
                                        <div>{msg.body}</div>
                                    </div>
                                ))}
                            </div>

                            <form className={s.form} onSubmit={handleReply}>
                                <textarea
                                    className={s.textarea}
                                    placeholder="Write a reply..."
                                    maxLength={MAX_BODY_CHARS}
                                    value={replyBody}
                                    onChange={(e) => setReplyBody(e.target.value)}
                                    disabled={!configured || submitting}
                                />
                                <div className={s.formFooter}>
                                    <span className={s.charCount}>
                                        {replyBody.length}/{MAX_BODY_CHARS}
                                    </span>
                                    <Button
                                        type="submit"
                                        disabled={!configured || submitting || !replyBody.trim()}
                                    >
                                        <span className={s.btnInner}>
                                            <FaPaperPlane size={12} />
                                            <span>{submitting ? "Sending..." : "Send reply"}</span>
                                        </span>
                                    </Button>
                                </div>
                            </form>
                        </>
                    ) : (
                        <>
                            <form className={s.form} onSubmit={handleCreateTicket}>
                                <input
                                    type="text"
                                    name="website"
                                    tabIndex={-1}
                                    autoComplete="off"
                                    className={s.honeypot}
                                    value={honeypot}
                                    onChange={(e) => setHoneypot(e.target.value)}
                                    aria-hidden="true"
                                />
                                <textarea
                                    className={s.textarea}
                                    placeholder="Describe a bug, suggestion, or data issue..."
                                    maxLength={MAX_BODY_CHARS}
                                    value={messageBody}
                                    onChange={(e) => setMessageBody(e.target.value)}
                                    disabled={!configured || submitting}
                                />
                                <div className={s.formFooter}>
                                    <span className={s.charCount}>
                                        {messageBody.length}/{MAX_BODY_CHARS}
                                    </span>
                                    <Button
                                        type="submit"
                                        disabled={!configured || submitting || !messageBody.trim()}
                                    >
                                        <span className={s.btnInner}>
                                            <FaPaperPlane size={12} />
                                            <span>{submitting ? "Sending..." : "Send feedback"}</span>
                                        </span>
                                    </Button>
                                </div>
                            </form>

                            {tickets.length > 0 && (
                                <>
                                    <hr className={s.divider} />
                                    <strong>Your messages</strong>
                                    <div className={s.ticketList}>
                                        {tickets.map((t) => {
                                            const isUnread =
                                                t.last_author === "admin" &&
                                                t.updated_at > (lastSeenByTicket[t.id] ?? 0)
                                            return (
                                                <button
                                                    key={t.id}
                                                    type="button"
                                                    className={s.ticketItem}
                                                    disabled={loading}
                                                    onClick={() => void openThread(t.id)}
                                                >
                                                    <div className={s.ticketPreview}>
                                                        {isUnread && <span className={s.unreadDot} />}
                                                        <span>{t.preview}</span>
                                                    </div>
                                                    <div className={s.ticketMeta}>
                                                        <span>{t.message_count} message{t.message_count === 1 ? "" : "s"}</span>
                                                        <span>{new Date(t.updated_at).toLocaleDateString()}</span>
                                                    </div>
                                                </button>
                                            )
                                        })}
                                    </div>
                                </>
                            )}
                        </>
                    )}
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    )
}
