/**
 * Adapted from Orca (src/main/electron-updater-loader.ts). Orca is
 * MIT-licensed — Copyright (c) 2026 Lovecast Inc. See
 * THIRD-PARTY-NOTICES.md at the repository root.
 *
 * electron-updater is an optional runtime dependency of the
 * update service: if the module is not installed (a build that
 * predates the dependency landing in package.json), the service
 * stays quietly unsupported instead of failing the app's startup.
 * The structural type keeps the rest of main free of a hard
 * import of the package.
 */
export interface ElectronUpdaterModule {
  autoUpdater: import('./app-updater').AutoUpdaterLike
}

export async function loadElectronUpdater(): Promise<ElectronUpdaterModule | null> {
  try {
    // A variable specifier on purpose: the module is optional, so
    // neither the type checker nor the bundler may resolve it —
    // its presence is a runtime fact, checked here. (When the
    // dependency lands in package.json, electron-vite externalizes
    // it and this resolves from the app's node_modules as usual.)
    const specifier = 'electron-updater'
    const mod = (await import(/* @vite-ignore */ specifier)) as unknown as ElectronUpdaterModule
    return mod && typeof mod === 'object' && mod.autoUpdater ? mod : null
  } catch {
    return null
  }
}
