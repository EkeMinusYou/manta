import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'
import { applyBootTheme } from './lib/document-theme'
import { TooltipProvider } from './components/ui/tooltip'

// The Orca token foundation keys its dark palette on a .dark class
// (Orca sets it from its theme setting). Before React mounts — and
// before the host settings arrive over IPC — seed the class from
// the last resolved palette (lib/document-theme.ts, batch BA); App's
// appearance effect owns every application after that, including
// live OS flips under the 'system' mode.
applyBootTheme()

// Orca wraps its whole app in TooltipProvider (App.tsx): Radix
// Tooltip throws during render without one, and with no error
// boundary that unmounts the entire tree — the shortcuts settings
// page (every row carries a Tooltip) rendered as a black screen.
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <TooltipProvider>
      <App />
    </TooltipProvider>
  </React.StrictMode>
)
