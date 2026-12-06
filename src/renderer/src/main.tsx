import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'

// The Orca token foundation keys its dark palette on a .dark class
// (Orca sets it from its theme setting; Manta follows the OS scheme,
// the same source the pre-port UI used via color-scheme).
const scheme = window.matchMedia('(prefers-color-scheme: dark)')
const applyScheme = (): void => {
  document.documentElement.classList.toggle('dark', scheme.matches)
}
applyScheme()
scheme.addEventListener('change', applyScheme)

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
