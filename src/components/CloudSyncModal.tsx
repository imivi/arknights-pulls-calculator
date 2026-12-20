import s from "./CloudSyncModal.module.scss"

import { Dialog } from "radix-ui"
import { FormEvent, useEffect, useRef, useState } from "react"
import { FaCheck, FaCloud, FaCopy, FaLink, FaSync, FaTimes, FaUnlink } from "react-icons/fa"
import Button from "./Button"
import { useDarkModeStore } from "../stores/useDarkModeStore"
import { useSyncStore } from "../stores/useSyncStore"
import {
    buildSyncLink,
    disableSync,
    enableSync,
    linkDevice,
    syncNow,
} from "../utils/cloudSync"
import { isSyncConfigured } from "../utils/syncStorage"

function getStatusLabel(syncCode: string | null, status: string): string {
    if (!syncCode) return "Off"
    if (status === "syncing") return "Syncing..."
    if (status === "synced") return "Synced"
    if (status === "error") return "Error"
    return "On"
}

export default function CloudSyncModal() {
    const { darkMode } = useDarkModeStore()
    const { syncCode, status, lastSyncedAt, errorMessage } = useSyncStore()
    const [open, setOpen] = useState(false)
    const [linkInput, setLinkInput] = useState("")
    const [copiedKind, setCopiedKind] = useState<"code" | "link" | null>(null)
    const copyTimeoutRef = useRef<number>(0)

    const configured = isSyncConfigured()
    const isSyncing = status === "syncing"
    const badgeStatus = syncCode ? status : "off"

    useEffect(() => {
        return () => window.clearTimeout(copyTimeoutRef.current)
    }, [])

    function handleCopy(kind: "code" | "link", text: string) {
        navigator.clipboard?.writeText(text).then(() => {
            setCopiedKind(kind)
            window.clearTimeout(copyTimeoutRef.current)
            copyTimeoutRef.current = window.setTimeout(() => setCopiedKind(null), 2000)
        }).catch(() => {
            // Clipboard access may be restricted; passphrase remains selectable in UI.
        })
    }

    async function handleEnable() {
        await enableSync()
    }

    async function handleLinkSubmit(e: FormEvent) {
        e.preventDefault()
        const ok = await linkDevice(linkInput)
        if (ok) {
            setLinkInput("")
        }
    }

    return (
        <Dialog.Root open={open} onOpenChange={setOpen}>
            <div className={s.triggerRow}>
                <Dialog.Trigger asChild>
                    <Button type="button">
                        <span className={s.triggerBtn}>
                            <FaCloud size={15} />
                            <span>Cloud Sync</span>
                            <span className={s.statusBadge} data-status={badgeStatus}>
                                {getStatusLabel(syncCode, status)}
                            </span>
                        </span>
                    </Button>
                </Dialog.Trigger>
            </div>

            <Dialog.Portal>
                <Dialog.Overlay className={s.Overlay} />
                <Dialog.Content className={s.Content} data-dark={darkMode}>
                    <div className={s.header}>
                        <Dialog.Title className={s.title}>
                            <FaCloud size={18} />
                            <span>Cloud Sync</span>
                        </Dialog.Title>
                        <Dialog.Close asChild>
                            <button type="button" className={s.closeBtn} aria-label="Close">
                                <FaTimes size={16} />
                            </button>
                        </Dialog.Close>
                    </div>

                    <Dialog.Description className={s.description}>
                        Keep your resources, pull plans, and settings synced across devices. No account needed.
                    </Dialog.Description>

                    {!configured && (
                        <div className={s.notice}>
                            Cloud sync server URL is not configured (<code>VITE_SYNC_API_URL</code>).
                        </div>
                    )}

                    {errorMessage && (
                        <div className={s.errorBox}>
                            {errorMessage}
                        </div>
                    )}

                    {!syncCode ? (
                        <>
                            <div className={s.section}>
                                <strong>New to Cloud Sync?</strong>
                                <Button
                                    type="button"
                                    disabled={!configured || isSyncing}
                                    onClick={handleEnable}
                                >
                                    <span className={s.triggerBtn}>
                                        <FaCloud size={14} />
                                        <span>{isSyncing ? "Enabling..." : "Enable Cloud Sync"}</span>
                                    </span>
                                </Button>
                                <p className={s.metaText}>
                                    Saves this device's data and generates a secret passphrase you can enter on other devices.
                                </p>
                            </div>

                            <div className={s.dividerWithText}>or</div>

                            <form className={s.section} onSubmit={handleLinkSubmit}>
                                <strong>Already have a passphrase?</strong>
                                <div className={s.formRow}>
                                    <input
                                        type="text"
                                        className={s.textInput}
                                        placeholder="word-word-word-word-word"
                                        value={linkInput}
                                        onChange={(e) => setLinkInput(e.target.value)}
                                        disabled={!configured || isSyncing}
                                    />
                                    <Button type="submit" disabled={!configured || isSyncing || !linkInput.trim()}>
                                        <span className={s.triggerBtn}>
                                            <FaLink size={13} />
                                            <span>Link</span>
                                        </span>
                                    </Button>
                                </div>
                                <p className={s.metaText}>
                                    Downloads your synced data and replaces settings on this device.
                                </p>
                            </form>
                        </>
                    ) : (
                        <>
                            <div className={s.section}>
                                <strong>Your sync passphrase</strong>
                                <div className={s.codeBox}>{syncCode}</div>
                                <div className={s.buttonRow}>
                                    <Button type="button" onClick={() => handleCopy("code", syncCode)}>
                                        <span className={s.triggerBtn}>
                                            {copiedKind === "code" ? <FaCheck size={13} /> : <FaCopy size={13} />}
                                            <span>{copiedKind === "code" ? "Copied passphrase" : "Copy passphrase"}</span>
                                        </span>
                                    </Button>
                                    <Button type="button" onClick={() => handleCopy("link", buildSyncLink(syncCode))}>
                                        <span className={s.triggerBtn}>
                                            {copiedKind === "link" ? <FaCheck size={13} /> : <FaLink size={13} />}
                                            <span>{copiedKind === "link" ? "Copied link" : "Copy sync link"}</span>
                                        </span>
                                    </Button>
                                </div>
                                <p className={s.metaText}>
                                    To link another device, open the sync link there or paste this passphrase into Cloud Sync.
                                </p>
                                <p className={s.metaText}>
                                    Keep it private: anyone with this passphrase or link can view or overwrite your settings.
                                </p>
                            </div>

                            {lastSyncedAt && (
                                <p className={s.metaText}>
                                    Last synced: {new Date(lastSyncedAt).toLocaleTimeString()}
                                </p>
                            )}

                            <hr className={s.divider} />

                            <div className={s.footerActions}>
                                <Button
                                    type="button"
                                    disabled={!configured || isSyncing}
                                    onClick={() => void syncNow()}
                                >
                                    <span className={s.triggerBtn}>
                                        <FaSync size={13} />
                                        <span>{isSyncing ? "Syncing..." : "Sync now"}</span>
                                    </span>
                                </Button>

                                <Button type="button" onClick={disableSync}>
                                    <span className={s.triggerBtn}>
                                        <FaUnlink size={13} />
                                        <span>Disable sync</span>
                                    </span>
                                </Button>
                            </div>
                        </>
                    )}
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    )
}
