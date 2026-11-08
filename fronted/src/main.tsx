import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { prepareAdminViewSession } from './api/adminViewSession'

// If exchange fails the usual read-only authentication screen handles the
// expired session; no user or administrator credentials are substituted.
await prepareAdminViewSession().catch(() => {})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
