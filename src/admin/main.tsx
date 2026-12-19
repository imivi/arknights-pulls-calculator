import "normalize.css"
import "../styles/globals.scss"
import "../fonts/Inter.ttf"

import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import AdminApp from "./AdminApp"

createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <AdminApp />
    </StrictMode>,
)
