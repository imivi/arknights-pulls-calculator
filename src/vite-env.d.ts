/// <reference types="vite/client" />

interface ImportMetaEnv {
    readonly VITE_ASSETS_BASE_URL?: string
    readonly VITE_SYNC_API_URL?: string
}

interface ImportMeta {
    readonly env: ImportMetaEnv
}
