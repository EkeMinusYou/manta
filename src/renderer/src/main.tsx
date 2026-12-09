import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'
import { applyBootTheme } from './lib/document-theme'

// The Orca token foundation keys its dark palette on a .dark class
// (Orca sets it from its theme setting). Before React mounts — and
// before the host settings arrive over IPC — seed the class from
// the last resolved palette (lib/document-theme.ts, batch BA); App's
// appearance effect owns every application after that, including
// live OS flips under the 'system' mode.
applyBootTheme()

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
