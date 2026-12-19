import { afterAll, beforeAll, describe, expect, test } from "vitest"
import type { AddressInfo } from "node:net"

// @ts-expect-error sync-server/server.mjs is a plain JS module outside tsconfig include
import { createSyncServer } from "../../sync-server/server.mjs"

const ADMIN_TOKEN = "test-admin-secret"
const USER_A_TOKEN = "a".repeat(32)
const USER_B_TOKEN = "b".repeat(32)

let baseUrl = ""
let closeServer: () => Promise<void>

beforeAll(async () => {
    const instance = createSyncServer({
        port: 0,
        dbPath: ":memory:",
        allowedOrigins: "*",
        adminToken: ADMIN_TOKEN,
    })
    closeServer = instance.close

    await new Promise<void>((resolve) => {
        instance.server.listen(0, "127.0.0.1", () => {
            const addr = instance.server.address() as AddressInfo
            baseUrl = `http://127.0.0.1:${addr.port}`
            resolve()
        })
    })
})

afterAll(async () => {
    await closeServer()
})

describe("sync-server cloud sync + feedback tickets", () => {
    test("cloud sync GET/PUT /<64-hex> still works", async () => {
        const storageId = "f".repeat(64)
        const payload = JSON.stringify({ version: 1, monthlyCard: true })

        const putRes = await fetch(`${baseUrl}/${storageId}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: payload,
        })
        expect(putRes.status).toBe(200)

        const getRes = await fetch(`${baseUrl}/${storageId}`)
        expect(getRes.status).toBe(200)
        expect(await getRes.json()).toEqual({ version: 1, monthlyCard: true })
    })

    test("isolates multiple tickets per user and blocks cross-user access", async () => {
        const t1 = await fetch(`${baseUrl}/tickets`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-Feedback-Token": USER_A_TOKEN,
            },
            body: JSON.stringify({ body: "User A first ticket" }),
        })
        expect(t1.status).toBe(201)
        const t1Data = (await t1.json()) as { id: string }

        const t2 = await fetch(`${baseUrl}/tickets`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-Feedback-Token": USER_A_TOKEN,
            },
            body: JSON.stringify({ body: "User A second ticket" }),
        })
        expect(t2.status).toBe(201)

        const t3 = await fetch(`${baseUrl}/tickets`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-Feedback-Token": USER_B_TOKEN,
            },
            body: JSON.stringify({ body: "User B ticket" }),
        })
        expect(t3.status).toBe(201)
        const t3Data = (await t3.json()) as { id: string }

        const listA = await fetch(`${baseUrl}/tickets`, {
            headers: { "X-Feedback-Token": USER_A_TOKEN },
        })
        expect(listA.status).toBe(200)
        const listAData = (await listA.json()) as { tickets: Array<{ id: string }> }
        expect(listAData.tickets).toHaveLength(2)

        const listB = await fetch(`${baseUrl}/tickets`, {
            headers: { "X-Feedback-Token": USER_B_TOKEN },
        })
        const listBData = (await listB.json()) as { tickets: Array<{ id: string }> }
        expect(listBData.tickets).toHaveLength(1)
        expect(listBData.tickets[0].id).toBe(t3Data.id)

        // User A cannot read or reply to User B's ticket
        const crossGet = await fetch(`${baseUrl}/tickets/${t3Data.id}`, {
            headers: { "X-Feedback-Token": USER_A_TOKEN },
        })
        expect(crossGet.status).toBe(404)

        const crossReply = await fetch(`${baseUrl}/tickets/${t3Data.id}/messages`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-Feedback-Token": USER_A_TOKEN,
            },
            body: JSON.stringify({ body: "Snooping" }),
        })
        expect(crossReply.status).toBe(404)

        // Admin replies and user replies back
        const adminReply = await fetch(`${baseUrl}/admin/tickets/${t1Data.id}/messages`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${ADMIN_TOKEN}`,
            },
            body: JSON.stringify({ body: "Thanks, fixed!" }),
        })
        expect(adminReply.status).toBe(201)

        const userFollowUp = await fetch(`${baseUrl}/tickets/${t1Data.id}/messages`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-Feedback-Token": USER_A_TOKEN,
            },
            body: JSON.stringify({ body: "Confirmed, works now." }),
        })
        expect(userFollowUp.status).toBe(201)

        const threadRes = await fetch(`${baseUrl}/tickets/${t1Data.id}`, {
            headers: { "X-Feedback-Token": USER_A_TOKEN },
        })
        const thread = (await threadRes.json()) as {
            messages: Array<{ author: string; body: string }>
        }
        expect(thread.messages.map((m) => [m.author, m.body])).toEqual([
            ["user", "User A first ticket"],
            ["admin", "Thanks, fixed!"],
            ["user", "Confirmed, works now."],
        ])
    })

    test("honeypot silently drops spam without creating a ticket", async () => {
        const token = "c".repeat(32)
        const spamRes = await fetch(`${baseUrl}/tickets`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-Feedback-Token": token,
            },
            body: JSON.stringify({ body: "Buy cheap stuff", website: "http://spam.example" }),
        })
        expect(spamRes.status).toBe(201)

        const listRes = await fetch(`${baseUrl}/tickets`, {
            headers: { "X-Feedback-Token": token },
        })
        const listData = (await listRes.json()) as { tickets: unknown[] }
        expect(listData.tickets).toHaveLength(0)
    })

    test("admin endpoints require valid Bearer token and support delete", async () => {
        const unauth = await fetch(`${baseUrl}/admin/tickets`)
        expect(unauth.status).toBe(401)

        const wrongAuth = await fetch(`${baseUrl}/admin/tickets`, {
            headers: { Authorization: "Bearer wrong-token" },
        })
        expect(wrongAuth.status).toBe(401)

        const listRes = await fetch(`${baseUrl}/admin/tickets`, {
            headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
        })
        expect(listRes.status).toBe(200)
        const { tickets } = (await listRes.json()) as { tickets: Array<{ id: string }> }
        expect(tickets.length).toBeGreaterThan(0)

        const targetId = tickets[0].id
        const delRes = await fetch(`${baseUrl}/admin/tickets/${targetId}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
        })
        expect(delRes.status).toBe(200)

        const afterDel = await fetch(`${baseUrl}/admin/tickets/${targetId}`, {
            headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
        })
        expect(afterDel.status).toBe(404)
    })
})
