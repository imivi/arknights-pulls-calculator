export const WORDLIST: readonly string[] = [
    "abjurer", "abyssal", "aciddrop", "adnachiel", "aegir", "akafuyu", "aketon", "alloy", "ambusher", "amiya", "anaty", "andoain", "angelina", "annihilation", "ansel", "ardelia",
    "ascalon", "ash", "aslan", "babel", "bagpipe", "banner", "bard", "beagle", "besieger", "bibeak", "blacksteel", "blaster", "blaze", "blemishine", "blitz", "bolivar",
    "breeze", "caerula", "caprinae", "cardigan", "castle", "cautus", "ceobe", "cerato", "ceylon", "charger", "chen", "chernobog", "chongyue", "cliffheart", "closure", "clue",
    "collapsal", "columbia", "contingency", "contract", "crownslayer", "crusher", "crystalline", "cuora", "dagda", "damazti", "deadeye", "degenbrecher", "device", "doctor", "dollkeeper", "dorothy",
    "draco", "dreadnought", "drone", "dublinn", "durin", "dusk", "eblana", "ela", "elafia", "elite", "elliot", "elysium", "emperor", "ester", "eunectes", "executor",
    "exusiai", "eyja", "factory", "fang", "faust", "federico", "feline", "fiammetta", "flagbearer", "flinger", "flint", "forte", "franka", "friston", "frost", "frostleaf",
    "frostnova", "fuze", "gavial", "gel", "gertrude", "gladiia", "glasgow", "gnosis", "goldenglow", "gravel", "grindstone", "guard", "gummy", "harmonie", "harold", "headhunt",
    "hexer", "hibiscus", "higashi", "highmore", "hoederer", "horn", "hoshiguma", "iana", "iberia", "ifrit", "indigo", "indra", "ines", "irene", "istina", "jessica",
    "juggernaut", "justice", "kafka", "kaltsit", "karlan", "kazdel", "keton", "kevin", "kirara", "kirsten", "kjerag", "kreide", "kroos", "kuranta", "lancet", "lappland",
    "laterano", "lava", "leithanien", "lemuen", "liberi", "lin", "ling", "liskarm", "logos", "lord", "loxic", "lumen", "lungmen", "lupus", "magallan", "mandragora",
    "manfred", "manganese", "manticore", "mastery", "mayer", "medic", "melantha", "mephisto", "merchant", "meteorite", "minos", "mizuki", "mlynar", "module", "morgan", "mostima",
    "mountain", "mousse", "mudrock", "muelsyse", "myrrh", "myrtle", "narantuya", "nearl", "nian", "nightingale", "noir", "oni", "originite", "originium", "orirock", "oriron",
    "orundum", "passenger", "patriot", "penance", "penguin", "pepe", "perfumer", "perro", "phalanx", "phantom", "phidia", "pioneer", "pity", "plume", "pompeii", "pramanix",
    "protector", "ptilopsis", "pudding", "puller", "pusher", "puzzle", "pythia", "qiubai", "rangers", "ray", "reaper", "recruit", "red", "reed", "reproba", "reunion",
    "rhine", "rhodes", "robin", "rope", "rosa", "rosmontis", "saga", "saileach", "salt", "sami", "sanity", "sankta", "santalla", "sargon", "saria", "savra",
    "schwarz", "seaborn", "shamare", "shaw", "shining", "shirayuki", "shu", "siege", "silence", "silverash", "siracusa", "skadi", "sniper", "solvent", "spark", "specialist",
]

export function getSyncApiUrl(): string {
    return (import.meta.env.VITE_SYNC_API_URL ?? "").trim().replace(/\/+$/, "")
}

export function isSyncConfigured(): boolean {
    return getSyncApiUrl().length > 0
}

export function normalizeSyncCode(syncCode: string): string {
    return syncCode.trim().toLowerCase().replace(/\s+/g, "-")
}

export function generateSyncCode(): string {
    const bytes = new Uint8Array(5)
    crypto.getRandomValues(bytes)
    return Array.from(bytes, (b) => WORDLIST[b]).join("-")
}

export async function deriveStorageId(syncCode: string): Promise<string> {
    const encoded = new TextEncoder().encode(normalizeSyncCode(syncCode))
    const hashBuffer = await crypto.subtle.digest("SHA-256", encoded)
    return Array.from(new Uint8Array(hashBuffer))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("")
}

export async function pushToCloud(syncCode: string, stateJson: string): Promise<void> {
    const apiUrl = getSyncApiUrl()
    if (!apiUrl) {
        throw new Error("Cloud sync API URL is not configured (VITE_SYNC_API_URL).")
    }

    const storageId = await deriveStorageId(syncCode)
    const res = await fetch(`${apiUrl}/${storageId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: stateJson,
    })

    if (!res.ok) {
        const message = await res.text().catch(() => "")
        throw new Error(message || `Sync upload failed (${res.status})`)
    }
}

export async function pullFromCloud(syncCode: string): Promise<string | null> {
    const apiUrl = getSyncApiUrl()
    if (!apiUrl) {
        throw new Error("Cloud sync API URL is not configured (VITE_SYNC_API_URL).")
    }

    const storageId = await deriveStorageId(syncCode)
    const res = await fetch(`${apiUrl}/${storageId}`)

    if (res.status === 404) {
        return null
    }

    if (!res.ok) {
        const message = await res.text().catch(() => "")
        throw new Error(message || `Sync download failed (${res.status})`)
    }

    return res.text()
}
