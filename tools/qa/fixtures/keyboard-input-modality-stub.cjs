// Test stub for src/renderer/src/lib/keyboard/keyboard-input-modality.ts.
// The real module reads Vite's import.meta.hot at module scope, which
// jiti's CommonJS transform cannot compile; the shortcuts-page SSR
// render test only exercises the module's isKeyboardOrVirtualFocus
// through tooltip's onFocus handler, which SSR never invokes.
module.exports = { isKeyboardOrVirtualFocus: () => false }
