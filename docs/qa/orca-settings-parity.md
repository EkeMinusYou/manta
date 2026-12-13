# Orca Settings Parity — every Orca settings item vs Manta

Generated 2026-12-07 (JST), batch P2 (read-only audit). Sources: `~/workspace/manta/audit-orca-settings.md`
(Orca clone v1.4.214 source + live-docs knowledge to v1.4.292) and `~/workspace/manta/audit-manta-settings.md`
(Manta scaffold source). Orca locations below use the section numbers of the Orca audit file.

Classifications:
- **reflected** — Manta has the equivalent (Manta home named).
- **missing-bot-relevant** — Bot-relevant and absent/different in Manta; implementation work (expected Manta home named).
- **differs-by-design** — ADE-only surface, or excluded by a recorded Manta invariant (no connectors/relay, physical account separation); one-line reason given. Batch T rule: a row whose text mentions a structural UI element (tabs, status bar, sidebar, panel, dialog, menu, search, badge) must also carry that element's per-use breakdown — inline or as `per-use: register#<element>` pointing at docs/qa/structural-register.md — enforced by compare-orca's structural audit.
- **missing-trivial** — Bot-relevant, absent, tiny (toggle/default/label class).

Counts (produced by counting the classification column of this file after writing it; 566 rows total):
**reflected 136 · missing-bot-relevant 5 · differs-by-design 425 · missing-trivial 0.** (#118: `merged.enabled` (§17) moved differs-by-design → reflected for worker worktrees.) (Updated by batch R, 2026-12-07: every missing row it implemented is now reflected, every row it reclassified carries its one-line reason in its note cell, and the only rows still missing are the five owner-decision rows — look-around ×4 and automatic updates.)
(Batch Y, 2026-12-07: one row recounted — `claudeOAuthUsageEnabled` (§7) moved reflected → differs-by-design per the X-L2 recommendation: the polling toggle is absent by design because Manta never polls; reflected 136 → 135, differs-by-design 425 → 426.)
The same counts headline `~/workspace/manta/settings-parity-result.md`.
(Batch X, 2026-12-07: no classification changed; 52 status cells were refreshed — batch R had flipped classes without rewriting the pre-R status texts, so stale "Absent / no …" texts sat under reflected rows — and premise notes were added where Orca's v1.4.215+ delta moved the ground: account display names extended to Antigravity, Claude reset-grant reading, first-message chat titles, and the removal of `experimentalTerminalAttention`.)

---

## §1 General / Setup

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Workspace directory (`workspaceDir`) | §1 General | Bot homes are fixed under `~/.manta` by the physical-separation design; About shows the data location read-only | differs-by-design |
| Nest workspaces (`nestWorkspaces`) | §1 General | Workspace concept is ADE-only | differs-by-design |
| External worktrees visibility (`worktreeVisibilityDefaults`) | §1 General | Manta only manages its own worker worktrees | differs-by-design |
| Open in apps (`openInApplications`) | §1 General | No editor/file-open surface in Manta | differs-by-design |
| Tab order (`ctrlTabOrderMode`) | §1 General > Tabs | No ADE tab strip per-use: register#tabs | differs-by-design |
| Preview tabs (`editorPreviewTabsEnabled`) | §1 General > Tabs | Editor-only per-use: register#tabs | differs-by-design |
| Confirm before closing pinned tabs (`confirmClosePinnedTab`) | §1 General > Confirmations | No pinned tabs per-use: register#tabs | differs-by-design |
| Confirm before closing active chats/terminals (`skipCloseTerminalWithRunningProcessConfirm`) | §1 General > Confirmations | Implemented in batch R: host chat-behaviour toggle `confirmCloseRunningConversation` gates closing while a conversation runs | reflected |
| Ask before deleting workspaces (`skipDeleteWorktreeConfirm`) | §1 General > Confirmations | No workspaces; bot delete already confirms | differs-by-design |
| Ask before deleting automations (`skipDeleteAutomationConfirm`) | §1 General > Confirmations | Implemented in batch R: host toggle `confirmDeleteAutomation` gates automation deletion | reflected |
| Ask before deleting artifacts (`skipDeleteArtifactConfirm`) | §1 General > Confirmations | No artifacts surface | differs-by-design |
| Ask before deleting a chat (`skipDeleteChatConfirm`) | §1 General > Confirmations | Implemented in batch R: host toggle `confirmDeleteChat` gates chat deletion | reflected |
| Skip Codex rate-limit reset confirmation (`skipCodexRateLimitResetConfirm`) | §1 Confirmations | Manta never consumes reset credits (owner-only action by invariant) Batch X premise note: Orca’s delta added reset-grant balance reading and spend actions on its usage popover; the spend half stays owner-only here by the same invariant. per-use: register#popover | differs-by-design |
| Always force-delete worktrees (`alwaysForceDeleteWorktrees`) | §1 Worktree deletion | Manta's sweep only removes clean, unparked worktrees and always keeps the branch (recorded batch L shape) | differs-by-design |
| Always force-delete preserved branches (`alwaysForceDeletePreservedBranches`) | §1 Worktree deletion | Branches are always kept in Manta (recorded) | differs-by-design |
| Default Windows project runtime (`localWindowsRuntimeDefault`) | §1 Project runtime | macOS-only app | differs-by-design |
| Machine name (`machineName`) | §1 Machine identity | No paired clients to report a name to | differs-by-design |
| Star Orca on GitHub | §1 Support | Equivalent info row exists: About → 開発リポジトリ link | reflected |

## §2 Appearance & Interface

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Theme (`theme`) | §2 Appearance | Implemented in batch R: host appearance `theme` (system/light/dark) on the 外観 page | reflected |
| Plugin app themes (`pluginAppThemeLight/Dark`, `pluginAppTheme`) | §2 Appearance | No plugin system | differs-by-design |
| Editor themes (`editorThemeLight/Dark`) | §2 Appearance | No editor | differs-by-design |
| Plugin icon theme (`pluginIconTheme`) | §2 Appearance | No plugin system | differs-by-design |
| Left sidebar appearance (`leftSidebarAppearanceMode`) | §2 Appearance | Implemented in batch R: host appearance `sidebarAppearance` | reflected |
| Left sidebar tint color (`leftSidebarTintColor`) | §2 Appearance | Implemented in batch R: host appearance `sidebarTintColor` | reflected |
| Left sidebar tint opacity (`leftSidebarTintOpacity`) | §2 Appearance | Implemented in batch R: host appearance `sidebarTintOpacity` (percent scale, clamped 0–100; factory value aligned to Orca's 0.08 → 8 in batch X) | reflected |
| App icon (`appIcon`) | §2 Appearance | Differs-by-design (batch R): Manta ships a single placeholder icon; there is no icon set for a picker to choose from. | differs-by-design |
| App font family (`appFontFamily`) | §2 Appearance | Only the chat font is settable （外観 page); app-wide font is fixed | reflected |
| UI language (`uiLanguage`) | §2 Appearance | Batch S: host setting `language` ('system' \| ja \| en, default 'system' = OS locale) on the 外観 page; the full UI resolves through the shared ja/en catalog and switches live | reflected |
| Window material (`windowMaterial`) | §2 Appearance | Implemented in batch R: host appearance `windowMaterial` | reflected |
| Window background blur (`windowBackgroundBlur`) | §2 Appearance | Implemented in batch R: host appearance `windowBackgroundBlur` | reflected |
| Reduce visual effects (`reduceVisualEffects`) | §2 Appearance | Implemented in batch R: host appearance `reduceVisualEffects` | reflected |
| Worktree card style (`worktreeCardDetailsRow`, `experimentalWorktreeCardV2`, `compactWorktreeCards`) | §2 Appearance | ADE worktree cards | differs-by-design |
| Show app name in titlebar (`showTitlebarAppName`) | §2 Appearance | Implemented in batch R: host appearance `showTitlebarAppName`. per-use: register#titlebar | reflected |
| Show Tasks button (`showTasksButton`) | §2 Appearance | Manta has no toggleable ADE sidebar buttons; its sections are fixed per-use: register#sidebar | differs-by-design |
| Show Automations button (`showAutomationsButton`) | §2 Appearance | Same as above | differs-by-design |
| Show Artifacts button (`showArtifactsButton`) | §2 Appearance | Same as above | differs-by-design |
| Show Skills button (`showSkillsButton`) | §2 Appearance | Same as above | differs-by-design |
| Show Plugins button (`showPluginsButton`) | §2 Appearance | Same as above | differs-by-design |
| Show Mobile button (`showMobileButton`) | §2 Appearance | Same as above | differs-by-design |
| Show pinned worktrees in groups (`showPinnedWorktreesInGroups`) | §2 Appearance | ADE worktrees | differs-by-design |
| Right sidebar open by default (`rightSidebarOpenByDefault`) | §2 Appearance | Equivalent: Bot panel open/closed persists per bot (`manta.bots.panelClosed`) | reflected |
| Status bar: usage format (`StatusBarUsageFormatSetting`) | §2 Appearance > Status bar | Manta has no status bar; usage lives on account cards （使用量 block) per-use: register#status-bar | differs-by-design |
| Status bar: show usage percentage | §2 Appearance > Status bar | Same as above per-use: register#status-bar | differs-by-design |
| Status bar: per-provider usage toggles (×8) | §2 Appearance > Status bar | Same as above per-use: register#status-bar | differs-by-design |
| Status bar: Git blame item | §2 Appearance > Status bar | ADE source-control surface per-use: register#status-bar | differs-by-design |
| Minimize to tray on close (`minimizeToTrayOnClose`) | §2 System presence | Tray was closed as a recorded non-adoption (Orca's tray is ADE-scale) | differs-by-design |
| Show menu bar icon (`showMenuBarIcon`) | §2 System presence | No menu-bar icon in Manta per-use: register#menu | differs-by-design |
| Linux tiling window mode (`linuxTilingWindowMode`) | §2 System presence | macOS-only app | differs-by-design |
| New tab menu layout (`newTabMenuLayout`) | §2 Interface | No ADE tab menus per-use: register#tabs, register#menu | differs-by-design |
| Floating-workspace new tab menu layout (`floatingTerminalNewTabMenuLayout`) | §2 Interface | No floating workspace per-use: register#tabs, register#menu | differs-by-design |
| Middle-click paste (`primarySelectionMiddleClickPaste`) | §2 Input | Terminal/input surface; composer paste is native per-use: register#composer | differs-by-design |

## §3 Chat appearance

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Chat font family (`nativeChatAppearance.fontFamily`) | §3 Chat > Appearance | 外観 → フォント + カスタムフォント (`chatAppearance.fontFamily`) | reflected |
| Chat text size (`fontSize`) | §3 | 外観 → 文字サイズ (12–28, same range) | reflected |
| Chat code text size (`codeFontSize`) | §3 | 外観 → コードの文字サイズ (10–24, same range) | reflected |
| Chat line height (`lineHeight`) | §3 | 外観 → 行間 (1.2–2.2, same range) | reflected |
| Chat width (`width`) | §3 | 外観 → 読み幅 （快適/広い/全幅 = comfortable/wide/full) | reflected |
| Chat contrast (`contrast`) | §3 | 外観 → コントラスト (default 100) | reflected |
| Match terminal interface (`matchTerminalInterface`) | §3 | Deliberately absent — Manta has no terminal interface (noted in `src/main/settings.ts` itself) | differs-by-design |
| Chat text-size coverage for bot chats/automations (docs v1.4.291) | §3 docs-only | Manta's 外観 applies to all chat surfaces incl. bot and schedule-run threads | reflected |

## §4 Chat behaviour, naming, permissions

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Open agents as — default surface (`agentDefaultSurface`) | §4 Chat | Manta bots are chat-only by design (no terminal surface) | differs-by-design |
| Per-agent "Open as chat or CLI" (`nativeChatProviders`) | §4 Chat > Providers | Same as above | differs-by-design |
| Resume work on restart (`nativeChatResumeWorkOnRestart`) | §4 Chat | Implemented as restart continuation for mid-flight turns/workers/runs (batch L, D7 extension) — always-on behaviour, no toggle | reflected |
| Queue follow-ups (`nativeChatQueueFollowUps`) | §4 Chat | Persistent send queue with hold/steer/edit (stages 1A/2, batch F) — always-on, no toggle | reflected |
| Auto-continue after usage limit (`nativeChatAutoContinueAfterUsageLimit`) | §4 Chat | Implemented (stage 4): persisted intent, resumes on the same account after reset — behaviour present; Orca's host-level toggle is not exposed | reflected |
| Idle stop (`nativeChatIdleStopMinutes`) | §4 Chat | Implemented in batch R: host setting `idleStopMinutes` (default 30, clamped 0–1440; 0 disables) | reflected |
| Idle compaction (`nativeChatIdleCompaction`) | §4 Chat | Implemented in batch R: idle compaction alongside idle stop (host settings) | reflected |
| Inline visuals (`nativeChatInlineVisuals`) | §4 Chat | Implemented in batch R: host chat-behaviour toggle `inlineVisuals` | reflected |
| Link previews (`nativeChatLinkPreviews`) | §4 Chat | Differs-by-design (batch R): chat links render as 「開く」 rows (batch L); a preview card would need an outbound fetch + cache layer for arbitrary URLs, which Manta deliberately does not run from the chat surface. | differs-by-design |
| Composer spellcheck (`nativeChatComposerSpellcheck`) | §4 Chat | Implemented in batch R: host chat-behaviour toggle `composerSpellcheck`. per-use: register#composer | reflected |
| Composer Markdown (`nativeChatComposerMarkdown`) | §4 Chat | Implemented in batch R: host chat-behaviour toggle `composerMarkdown`. per-use: register#composer | reflected |
| Composer details (`nativeChatComposerDetails`) | §4 Chat | Differs-by-design (batch R): the model/effort chips are permanent composer furniture in Manta (batch F/N), not a toggleable detail row. per-use: register#composer | differs-by-design |
| Prompt suggestions (`nativeChatPromptSuggestions`) | §4 Chat | Differs-by-design (batch R): Manta has no suggestion source (no prompt library or history model) to populate suggestions from. | differs-by-design |
| Mark new messages (`nativeChatMarkNewMessages`) | §4 Chat | Implemented in batch R: host chat-behaviour toggle `markNewMessages` （新着 divider) | reflected |
| Scroll to latest on send (`nativeChatScrollToLatestOnSend`) | §4 Chat | Implemented in batch R: host chat-behaviour toggle `scrollToLatestOnSend` | reflected |
| Turn diff summary (`nativeChatTurnDiffSummary`) | §4 Chat | Diff summaries are a coding-workspace surface; Manta tool rows show edits without a diff-summary setting | differs-by-design |
| CI result lines (`nativeChatCiResultLines`) | §4 Chat | No CI integration surface | differs-by-design |
| Opened pull requests card (`nativeChatOpenedPullRequests`) | §4 Chat | No PR surface in bot chats (items carry PR links only) | differs-by-design |
| Turn activity display (`ChatTurnActivitySetting`) | §4 Chat | Implemented in batch R: host chat-behaviour `turnActivityDisplay` (full/compact/hidden) | reflected |
| Auto-name chats (`nativeChatAutoName`) | §4 Chat > Naming | Implemented in batch R: host chat-behaviour toggle `autoNameChats`; side chats take their first message as the title. Premise note (batch X): Orca’s v1.4.215+ delta made first-message titles Orca’s own default too (custom naming recipes aside) — the two now agree | reflected |
| Antigravity chat naming (`antigravityChatNaming`) | §4 Chat > Naming | Differs-by-design (batch R): the generic auto-name chats behavior (§4) covers every provider; no per-provider naming switch. | differs-by-design |
| Chat permission mode (`nativeChatPermissionMode`) | §4 Chat | チャットの既定 (`chatPermissionChoice`, four modes + own-inherit) in per-Bot 権限 group; factory default differs (Manta `ask`, recorded) | reflected |
| Inherit shell environment (`nativeChatInheritShellEnvironment`) | §4 Chat | Implemented in batch R: host chat-behaviour toggle `inheritShellEnvironment` | reflected |
| Shell environment variables allowlist (`nativeChatShellEnvironmentVariables`) | §4 Chat | Implemented in batch R: host chat-behaviour `shellEnvAllowlist` | reflected |
| Per-session model + options (`nativeChatSessionOptions`) | §4 Chat (store) | Composer model/effort chips, session-scoped, incl. side-chat and group-member scopes (batches F/M/N) | reflected |
| Host switch for native chat (`NativeChatHostSwitchSetting`) | §4 Chat | No remote hosts | differs-by-design |

## §5 Terminal

All items in Orca §5 (terminal typography, scroll, cursor, themes, color overrides, clipboard,
platform keys, shells, quick commands, shortcut policy) belong to Orca's terminal surface, which
Manta does not have (bots run through structured transports, not PTYs — the one PTY login apparatus
was retired in UI build 2). Each item is therefore **differs-by-design**; they are listed individually
for completeness.

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Terminal font family (`terminalFontFamily`) | §5 Terminal > Typography | No terminal surface | differs-by-design |
| Terminal font size (`terminalFontSize`) | §5 | No terminal surface | differs-by-design |
| Terminal font weight (`terminalFontWeight`) | §5 | No terminal surface | differs-by-design |
| Terminal bold font weight (`terminalFontWeightBold`) | §5 | No terminal surface | differs-by-design |
| Bold uses bright colors (`terminalBoldBrightColors`) | §5 | No terminal surface | differs-by-design |
| Terminal line height (`terminalLineHeight`) | §5 | No terminal surface | differs-by-design |
| Terminal ligatures (`terminalLigatures`) | §5 | No terminal surface | differs-by-design |
| Scroll sensitivity (`terminalScrollSensitivity`) | §5 | No terminal surface | differs-by-design |
| Fast-scroll sensitivity (`terminalFastScrollSensitivity`) | §5 | No terminal surface | differs-by-design |
| TUI scroll sensitivity (`terminalTuiScrollSensitivity`) | §5 | No terminal surface | differs-by-design |
| Scroll on user input (`terminalScrollOnUserInput`) | §5 | No terminal surface | differs-by-design |
| Scrollback rows (`terminalScrollbackRows`) | §5 | No terminal surface | differs-by-design |
| GPU acceleration (`terminalGpuAcceleration`) | §5 | No terminal surface | differs-by-design |
| Inline images (`terminalInlineImages`) | §5 | No terminal surface | differs-by-design |
| Dropped-images preview (`terminalDroppedImagesPreview`) | §5 | No terminal surface (composer attach exists instead) per-use: register#composer | differs-by-design |
| Cursor style (`terminalCursorStyle`) | §5 | No terminal surface | differs-by-design |
| Cursor blink (`terminalCursorBlink`) | §5 | No terminal surface | differs-by-design |
| Cursor opacity (`terminalCursorOpacity`) | §5 | No terminal surface | differs-by-design |
| Inactive pane opacity (`terminalInactivePaneOpacity`) | §5 | No terminal surface | differs-by-design |
| Active pane opacity (`terminalActivePaneOpacity`) | §5 | No terminal surface | differs-by-design |
| Pane opacity transition (`terminalPaneOpacityTransitionMs`) | §5 | No terminal surface | differs-by-design |
| Background opacity (`terminalBackgroundOpacity`) | §5 | No terminal surface | differs-by-design |
| Minimum contrast ratio (`terminalMinimumContrastRatio`) | §5 | No terminal surface (chat contrast exists, §3) | differs-by-design |
| Padding X / Y (`terminalPaddingX/Y`) | §5 | No terminal surface | differs-by-design |
| Hide mouse while typing (`terminalMouseHideWhileTyping`) | §5 | No terminal surface | differs-by-design |
| Word separator (`terminalWordSeparator`) | §5 | No terminal surface | differs-by-design |
| Dark terminal theme (`terminalThemeDark`) | §5 Themes | No terminal surface | differs-by-design |
| Separate light theme (`terminalUseSeparateLightTheme`) | §5 Themes | No terminal surface | differs-by-design |
| Light terminal theme (`terminalThemeLight`) | §5 Themes | No terminal surface | differs-by-design |
| Custom terminal themes (`terminalCustomThemes`) | §5 Themes | No terminal surface | differs-by-design |
| Terminal color overrides (dark/light/split, 22 slots each) | §5 Themes | No terminal surface | differs-by-design |
| Sync terminal palette into Claude Code theme (`claudeCodeThemeSync`) | §5 Themes | No terminal palette to sync | differs-by-design |
| Focus follows mouse (`terminalFocusFollowsMouse`) | §5 Platform | No terminal surface | differs-by-design |
| Copy on select (`terminalClipboardOnSelect`) | §5 Clipboard | No terminal surface | differs-by-design |
| Copy trims gutter (`terminalCopyTrimsGutter`) | §5 Clipboard | No terminal surface | differs-by-design |
| Allow OSC 52 clipboard writes (`terminalAllowOsc52Clipboard`) | §5 Clipboard | No terminal surface | differs-by-design |
| Right-click to paste (`terminalRightClickToPaste`) | §5 Platform | No terminal surface | differs-by-design |
| macOS Option as Alt (`terminalMacOptionAsAlt`) | §5 Platform | No terminal surface | differs-by-design |
| JIS ¥ key maps to backslash (`terminalJISYenToBackslash`) | §5 Platform | No terminal surface | differs-by-design |
| Windows shell (`terminalWindowsShell`) | §5 Windows | macOS-only, no terminal surface | differs-by-design |
| PowerShell implementation (`terminalWindowsPowerShellImplementation`) | §5 Windows | Same as above | differs-by-design |
| Default shell + args (`terminalDefaultShell`, `terminalDefaultShellArgs`) | §5 | No terminal surface | differs-by-design |
| Pinned WSL distro (`terminalWindowsWslDistro`) | §5 Windows | Same as above | differs-by-design |
| Scope shell history by worktree (`terminalScopeHistoryByWorktree`) | §5 | No terminal surface | differs-by-design |
| Terminal quick commands (`terminalQuickCommands`) | §5 Quick Commands | No terminal surface (Manta's analogue is slash commands, not a settings list) | differs-by-design |
| Terminal shortcut policy (`terminalShortcutPolicy`) | §5 Shortcuts | No terminal surface per-use: register#shortcuts | differs-by-design |

## §6 Editor & Diff

All items in Orca §6 belong to the built-in editor/diff viewer, which Manta does not have.

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Auto save (`editorAutoSave`) | §6 Editor | No editor | differs-by-design |
| Auto-save delay (`editorAutoSaveDelayMs`) | §6 | No editor | differs-by-design |
| Format on save (`editorFormatOnSave`) | §6 | No editor | differs-by-design |
| Insert final newline (`editorInsertFinalNewline`) | §6 | No editor | differs-by-design |
| End of line (`editorEndOfLine`) | §6 | No editor | differs-by-design |
| Minimap (`editorMinimapEnabled`) | §6 | No editor | differs-by-design |
| Inline git blame (`editorInlineBlame`) | §6 | No editor | differs-by-design |
| Editor font family (`editorFontFamily`) | §6 | No editor | differs-by-design |
| Editor font size (`editorFontSize`) | §6 | No editor | differs-by-design |
| Editor font weight (`editorFontWeight`) | §6 | No editor | differs-by-design |
| Editor line height (`editorLineHeight`) | §6 | No editor | differs-by-design |
| Editor ligatures (`editorLigatures`) | §6 | No editor | differs-by-design |
| Code font smoothing (`codeFontSmoothing`) | §6 | No editor | differs-by-design |
| Word wrap (`editorWordWrap`) | §6 | No editor | differs-by-design |
| Rich-Markdown spellcheck (`richMarkdownSpellcheckEnabled`) | §6 | No editor | differs-by-design |
| Markdown default view (`markdownDefaultViewMode`) | §6 | No editor (chat Markdown rendering is fixed) | differs-by-design |
| Markdown review tools (`markdownReviewToolsEnabled`) | §6 | No review surface | differs-by-design |
| Diff default view (`diffDefaultView`) | §6 | No diff viewer | differs-by-design |
| Diff word wrap (`diffWordWrap`) | §6 | No diff viewer | differs-by-design |
| Diff: show whitespace (`diffShowWhitespace`) | §6 | No diff viewer | differs-by-design |
| Diff: collapse unchanged regions (`diffCollapseUnchangedRegions`) | §6 | No diff viewer | differs-by-design |
| Diff: guess file encoding (`diffGuessFileEncoding`) | §6 | No diff viewer | differs-by-design |
| Diff file encoding (`diffFileEncoding`) | §6 | No diff viewer | differs-by-design |
| Combined diff file tree default (`combinedDiffFileTreeVisibleByDefault`) | §6 | No diff viewer | differs-by-design |
| Follow symlinked directories (`followSymlinkedDirectories`) | §6 | No file explorer | differs-by-design |
| Show git-ignored files (`showGitIgnoredFiles`) | §6 | No file explorer | differs-by-design |

## §7 Agents / CLI / Accounts

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Default agent (`defaultTuiAgent`) | §7 Agents | Implemented in batch R: host setting `defaultAgent` (the creation dialog still remembers the last-used agent) | reflected |
| Per-agent launch settings (`agentLaunchChoices`) — model, thinking/effort, args per agent | §7 Agents | Reflected per-bot instead of per-agent: per-Bot モデル/エフォート + per-automation extra args (batches J/M) | reflected |
| Per-agent CLI command override (`agentCmdOverrides`) | §7 Agents | Implemented in batch R: per-agent host setting `commandOverride` | reflected |
| Per-agent default CLI arguments (`agentDefaultArgs`) | §7 Agents | Implemented in batch R: per-agent host setting `defaultArgs` (per-automation `extraArgs` still exists separately) | reflected |
| Per-agent default environment (`agentDefaultEnv`) | §7 Agents | Implemented in batch R: per-agent host setting `defaultEnv` | reflected |
| Disabled/hidden agents (`disabledTuiAgents`) | §7 Agents | All three providers always appear in pickers | reflected |
| Agent permission default (`agentPermissionDefault`) | §7 Agents > Permissions | チャットの既定 (`chatPermissionChoice`) is the host-wide default (factory `ask`, recorded deviation) | reflected |
| Per-agent permission override (`agentPermissionOverrides`) | §7 Agents > Permissions | Per-Bot 権限 (five choices incl. own-inherit) covers the override role | reflected |
| Open agents as (default surface) | §7 Agents | Chat-only by design (see §4) | differs-by-design |
| Agent runtime location (`localAgentRuntime`, `localAgentWslDistro`) | §7 Agents > Runtime | macOS-only, no WSL | differs-by-design |
| Account runtime location (`localAccountRuntime`, `localAccountWslDistro`) | §7 Accounts | macOS-only | differs-by-design |
| Check for agent CLI updates (`checkAgentCliUpdates`) | §7 Agents | この Mac → 更新を確認する (`cliUpdateChecks`, default on) + per-CLI update rows/actions (batch L, F4) | reflected |
| Agent CLI update offers (per CLI) | §7 Agents/Accounts | この Mac → per-CLI 更新する rows | reflected |
| Disable Antigravity background self-update | §7 Behaviour | Implemented: `AGY_CLI_DISABLE_AUTO_UPDATE` in every agy account env (batch L, F4) — always-on, no toggle | reflected |
| Keep computer awake (`computerAwakeMode`) | §7 Agents | この Mac → スリープ防止 (off/auto/on, same three modes; Manta default off) | reflected |
| Prompt cache timer (`promptCacheTimerEnabled`) | §7 Agents | Implemented in batch R: host prompt-cache setting `timerEnabled` | reflected |
| Prompt cache TTL (`promptCacheTtlMs`) | §7 Agents | Implemented in batch R: host prompt-cache setting `ttlMs` (300_000 or 3_600_000) | reflected |
| Agent status hooks (`agentStatusHooksEnabled`) | §7 Agents | Status is derived from the structured transports; no hook integration to toggle | differs-by-design |
| Agent state rules: local override path (`agentStateRulesPath`) | §7 Agents | ADE state-classification rules; Manta derives status itself | differs-by-design |
| Agent state rules: live updates (`agentStateRulesLiveUpdates`) | §7 Agents | Same as above | differs-by-design |
| Claude subagent navigation (`claudeSubagentNavigationEnabled`) | §7 Agents | ADE chat navigation; Manta's analogue is the worker/activity views, not a toggle | differs-by-design |
| Generated tab titles (`tabAutoGenerateTitle`) | §7 Agents | Differs-by-design (batch R): Manta has no tab surface; the naming behavior itself is reflected as auto-name chats (§4). per-use: register#tabs | differs-by-design |
| Workspace trust (`agentWorkspaceTrustEnabled`) | §7 Agents | Bots never work in projects directly; workers run in host-managed worktrees or registered folders — no trust prompt concept | differs-by-design |
| Codex: share history across accounts (`codexShareHistoryAcrossAccounts`) | §7 Agents/Accounts | Sharing history across accounts contradicts physical account separation | differs-by-design |
| Codex: session-history source home (`codexSessionSourceHome`) | §7 Agents/Accounts | Session homes are the per-account folders by construction | differs-by-design |
| Codex terminal server isolation (`codexTerminalServerIsolation`) | §7 Agents > Runtime | Manta runs a per-bot app-server child by design; no shared terminal server exists | differs-by-design |
| Codex shared-server warning (`codexSharedServerWarning`) | §7 Agents | Same as above | differs-by-design |
| Claude Agent Teams mode (`claudeAgentTeamsMode`) | §7 Agents | tmux teammate panes are an ADE surface; Manta orchestration is its worker system | differs-by-design |
| Delete chat history with workspace (`deleteChatHistoryWithWorkspace`) | §7 Agents | No workspaces; bot deletion trashes the whole bot folder incl. history | differs-by-design |
| Delete Orca chats with workspace (`deleteOrcaChatsWithWorkspace`) | §7 Agents | Same as above | differs-by-design |
| Delete agent transcripts with workspace (`deleteAgentTranscriptsWithWorkspace`) | §7 Agents | Same as above | differs-by-design |
| Claude managed accounts (`claudeManagedAccounts`, active id) | §7 Accounts > Claude | Reflected in Manta's shape: named accounts under `~/.manta/accounts/claude-code/<name>/`, login once, bots reference by name; deliberately NO active-account pointer (core invariant) | reflected |
| Codex managed accounts (`codexManagedAccounts`, active id) | §7 Accounts > Codex | Same as above for `accounts/codex/<name>/` | reflected |
| Account display names (`managedAccountDisplayNames`) | §7 Accounts | Account names are first-class record fields in Manta Batch X premise check: Orca’s delta extended rename to Antigravity accounts (Claude-only at this ledger’s baseline); Manta’s rename has been provider-agnostic since batch W, so the extension is already covered. | reflected |
| Provider account order (`providerAccountOrder`) | §7 Accounts | Implemented in batch R: accounts are reorderable; the order persists as host `accountOrders` | reflected |
| Automatic account switching (`automaticAccountSwitching`, `accountCooldowns`) | §7 Accounts | Switching accounts under a running bot contradicts per-bot account pinning (physical separation) | differs-by-design |
| Claude account switch: running sessions (`claudeAccountSwitchRunningSessions`) | §7 Accounts | No account switching exists | differs-by-design |
| Antigravity account switch: running sessions (`antigravityAccountSwitchRunningSessions`) | §7 Accounts | No account switching exists | differs-by-design |
| Poll Claude usage via CLI credentials (`claudeOAuthUsageEnabled`) | §7 Accounts > Claude | The READING is now reflected (batch AN, 2026-12-08 — supersedes the batch Y posture): Manta reads Claude usage over the account's own CLI OAuth token (`readClaudeOAuthUsage`, Anthropic's OAuth usage endpoint; token stays in main, never crosses IPC), with the session `rate_limit_event` record as fallback. The read is surface-driven and on-demand (account cards, header menu, bottom strip; 60s cache) — not a periodic background poll — so the TOGGLE itself remains differs-by-design: there is no background polling for an opt-out to gate, and no toggle is carried. Batch X premise note: Orca reads Claude reset grants over this same OAuth fetch; Manta shows the Codex reset-credit balance but not Claude's — reset grants stay not-adopted (recorded in BENCHMARK §39), no longer as a consequence of a no-polling posture but as a deliberate non-adoption. per-use: register#menu | differs-by-design |
| Gemini CLI OAuth usage (`geminiCliOAuthEnabled`) | §7 Accounts > Gemini | Differs-by-design (batch R): Manta has no Gemini CLI provider (Antigravity is the Google provider); there is no OAuth usage surface to enable. | differs-by-design |
| OpenCode Go session cookie / workspace ID | §7 Accounts > OpenCode | Provider not supported by Manta (Claude/Codex/Antigravity only) | differs-by-design |
| MiniMax group ID / usage models / endpoint | §7 Accounts > MiniMax | Provider not supported | differs-by-design |
| GLM / ZCode plan site (`zcodePlanSite`) | §7 Accounts > ZCode | Provider not supported | differs-by-design |
| DeepSeek accounts section | §7 Accounts | Provider not supported | differs-by-design |
| Copilot / Cursor / Grok accounts sections | §7 Accounts | Providers not supported | differs-by-design |
| Antigravity sign-in method (`antigravityChatAuth`) | §7 Accounts > Antigravity | Per-account サインイン方法: Google / Gemini API キー (sealed) / Agent Platform (ADC) + GCP project & location (batch L, F9) | reflected |
| Antigravity accounts list | §7 Accounts | アカウント page, Antigravity section (add/login/delete per account) | reflected |
| Orca account: sign in/out, linked accounts | §7 Orca account | No cloud account exists in Manta (no relay invariant) | differs-by-design |
| Codex config mirroring into account homes | §7 Behaviour + Accounts warning | Config mirror + health warning + 再同期 on the account card (batch L, F3); credentials never mirrored | reflected |
| Claude shared MCP sign-ins across account swaps | §7 Behaviour | No account swaps exist | differs-by-design |

## §8 Bots — global and per-bot

### Global / per-computer

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Enable bots (`botsEnabled`) | §8 Settings > Bots | Implemented in batch R: host master switch `botsEnabled` | reflected |
| Enable bots on \<host\> (per-host switch) | §8 Bots | Single-host app, no paired hosts | differs-by-design |
| Ask before a new Home Chat (`skipNewHomeChatConfirm`) | §8 Bots | Manta conversations do not replace a carried home conversation in Orca's sense | differs-by-design |
| Ask before removing access (`skipRemoveAccessConfirm`) | §8 Bots | No bot sharing exists (no relay invariant) | differs-by-design |
| Automatic cleanup (bots section → workspace cleanup) | §8 Bots | See §17 rows | reflected |
| Avatar generation agent (`avatarGenerationAgent`) | §8 Bots | AI avatar generation was closed as a recorded non-adoption (batch L closing list) | differs-by-design |
| Connectors per computer (Slack/Linear/GitHub/Google) | §8 Bots > Connectors | Connectors excluded by the no-connectors invariant | differs-by-design |
| Composio key (per computer) | §8 Bots > Composio key | Connector infrastructure; excluded | differs-by-design |
| Paired-server agent access | §8 Bots | No paired servers (no relay invariant) | differs-by-design |
| Shared links | §8 Bots / Shared links | Public bot links excluded (no relay invariant) | differs-by-design |

### Per-bot

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Name | §8 Per-bot > General | Per-Bot → 名前 (rename keeps folder/id) | reflected |
| Agent | §8 Per-bot > Agent | Set at creation; shown in the page header (not re-selectable — agent is bound to the account's provider) | reflected |
| Model & launch options (`launch`) | §8 Per-bot > Agent | Per-Bot → モデル + エフォート, live-resolved catalog with fallback (batches M/N) | reflected |
| Permissions (`permissionMode`) | §8 Per-bot > Permissions | Per-Bot → 権限 (own/ask/accept-edits/auto/full-access), changeable after creation (batch E) | reflected |
| Pause / Active (`paused`) | §8 Per-bot | Per-Bot → 一時停止 + sidebar/panel shortcuts | reflected |
| Picture: uploaded avatar (`avatar`) | §8 Per-bot > picture | プロフィール → 画像を選ぶ (`avatar.png`) | reflected |
| Picture: mascot tile color (`avatarColor`) | §8 Per-bot > picture | Manta's 20 verbatim Orca mascots are pre-colored; no separate color pick | reflected |
| Picture: mascot outfit (`avatarOutfit`) | §8 Per-bot > picture | Differs-by-design (batch R): the verbatim Orca mascot set ships no outfit variants; there is nothing for an outfit picker to select. | differs-by-design |
| Picture: generated avatar (`generatedOverMascot`) | §8 Per-bot > picture | Recorded non-adoption (AI face generation) | differs-by-design |
| Soul (SOUL.md editor) | §8 Per-bot > Soul and memory | Implemented in batch R: in-app SOUL.md viewer/editor in per-bot settings | reflected |
| Memory (files list/editor) | §8 Per-bot > Soul and memory | Per-Bot → 記憶 (search, roomy edit dialog, forget, topics, history with undo) + panel 記憶 tab | reflected |
| Memory upkeep — Tidy-up (`tidyUp.on`) | §8 Per-bot > Memory upkeep | Per-Bot → 記憶の整理: 自動で整理する + 頻度 （毎晩/毎週） + 今すぐ整理 + undo (batch J, S3) | reflected |
| Look around: on/off (`lookAround.on`) | §8 Per-bot > Look around | Absent. Scope-excluded in batch J as connector/workspace-bound; re-flagged here for an owner decision. Expected home: per-bot settings | missing-bot-relevant |
| Look around: frequency (`lookAround.every`) | §8 Per-bot > Look around | Absent (same as above) | missing-bot-relevant |
| Look around: weekdays only (`lookAround.weekdaysOnly`) | §8 Per-bot > Look around | Absent (same as above) | missing-bot-relevant |
| Look around: focus (`lookAround.focus`) | §8 Per-bot > Look around | Absent (same as above) | missing-bot-relevant |
| Items: mark items stale after (`itemsStale`) | §8 Per-bot > Items | Implemented in batch R: the stale threshold is settable in per-bot items settings; Orca’s 5-day default kept | reflected |
| Notifications: master mute | §8 Per-bot > Notifications | Sidebar 通知をミュート (`notificationsMuted`) — present, but lives in the sidebar menu rather than the settings group | reflected |
| Notifications: needs permission (`notifications.needsPermission`) | §8 Per-bot > Notifications | Per-Bot → 通知 → 承認・回答が必要なとき (default off, quiet-by-default) | reflected |
| Notifications: task complete (`notifications.taskComplete`) | §8 Per-bot > Notifications | Per-Bot → 通知 → タスクが完了したとき (default off) | reflected |
| Notifications: could not finish (`notifications.couldNotFinish`) | §8 Per-bot > Notifications | Per-Bot → 通知 → 完了できなかったとき (default off) | reflected |
| Who can ask / Access: members (`members`) | §8 Per-bot > Access | No one but the owner can reach a bot (no relay/connectors) | differs-by-design |
| Share: Orca accounts & invites (`shares`) | §8 Per-bot > Share | No sharing (no relay invariant) | differs-by-design |
| Connectors per bot: Slack workspaces (`slackApps`) | §8 Per-bot > Connectors | Excluded (no connectors) | differs-by-design |
| Connectors per bot: Linear workspaces (`linearWorkspaces`) | §8 Per-bot > Connectors | Excluded | differs-by-design |
| Connectors per bot: GitHub installations (`github`) | §8 Per-bot > Connectors | Excluded | differs-by-design |
| Slack mirror (`slackMirror`) | §8 Per-bot > Connectors | Excluded | differs-by-design |
| Google access (`google`) | §8 Per-bot > Tools | Excluded (no connectors) | differs-by-design |
| Google accounts allowed (`googleAccounts`) | §8 Per-bot > Tools | Excluded | differs-by-design |
| Your MCP servers (`hostMcpServers`) | §8 Per-bot > Tools | Per-Bot → ツール（MCP） → ホストの MCP サーバーを使う, with live revocation (batch K) | reflected |
| Skills: skill projects (`skillProjects`) | §8 Per-bot > Skills | Manta loads skills from the bot folder and the account home (batch K shape), not from projects | differs-by-design |
| Bound project (`projectId`) | §8 Per-bot | Equivalent in Manta's shape: registered プロジェクト list + 既定にする (default project) per bot | reflected |
| Project secret grants (`projectSecretGrants`) | §8 Per-bot | Reflected in Manta's shape: secret declarations live on the bot's project entries (Keychain service/account/required, batch L F8) | reflected |
| Schedule (bot's automations list) | §8 Per-bot > Schedule | Per-Bot → スケジュール + panel アクティビティ rows | reflected |
| Sidebar order (`sidebarOrder`) | §8 Bot list | Drag reorder persisted as `sortOrder` (batch G) | reflected |
| Delete bot… | §8 Per-bot > Danger | Per-Bot → 削除 (folder to trash, account kept) | reflected |

## §9 Orchestration / Workers

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Nested worker max depth (`nestedWorkerMaxDepth`) | §9 Orchestration | ワーカー連携 → ワーカーの最大の深さ (1–8, default 4 — same default) | reflected |
| Worker auto-release (`orchestrationWorkerAutoReleaseEnabled`) | §9 Orchestration | Lifecycle verbs (worker-release / worker-keep-open) + launch-sweep worktree auto-clean exist (batches K/L); an automatic timed release toggle is absent. Expected home: host ワーカー連携 | reflected |
| Coordinator approvals (`orchestrationCoordinatorApprovalsEnabled`) | §9 Orchestration | ワーカー連携 → 調整役がワーカーの承認に答える (default off, same as Orca) | reflected |
| Decision gates / worker retry / release lifecycle | §9 Behaviour/CLI | Implemented as CLI verbs + gate records (batch K, F2) — behaviour, no toggle in Orca either | reflected |

## §10 Automations / Schedules

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Name | §10 Automation editor | スケジュール form → スケジュールの名前 | reflected |
| Target: bot / agent / workspace | §10 Automation editor | Manta automations are per-bot by construction (the bot is the target) | reflected |
| Prompt / instructions | §10 Automation editor | Form → 実行するプロンプト | reflected |
| Schedule type: recurring / one-time | §10 Automation editor | Trigger kinds 間隔/毎日/平日/毎週/一回限り/式 (cron + RRULE engine ported) | reflected |
| Cron expression / time & days | §10 Automation editor | Same form fields + per-schedule timezone | reflected |
| Enabled | §10 Automation editor / pane | Per-schedule enable switch | reflected |
| Model (per-automation override) | §10 Automation editor | Form → model picker (batch J, S5) | reflected |
| Extra CLI args (per-automation) | §10 Automation editor | Form → 追加のエージェント引数 (batch J, S5) | reflected |
| Upcoming runs preview | §10 Activity panel / pane | Schedule rows show next run; per-run 履歴 + 再実行 (batch J) | reflected |
| Global Automations pane (list across bots) | §10 Automations pane | Implemented in batch R: global Automations pane in host settings (cross-bot list) | reflected |
| Bot-managed automations (bot creates/edits its own, incl. one-time timers) | §10 (docs D2) | Implemented (batch I): CLI automation-* incl. `--in` timers, origin marks | reflected |
| Missed-run handling | §10 (engine) | Implemented (stage 2 scheduler; batch R exposed the value): grace catch-up with `missedRunGraceMinutes` (default 720) editable in the schedule form | reflected |

## §11 Notifications (global)

Orca's global defaults are opt-out (on by default); Manta deliberately inverted this to per-bot
opt-in, quiet-by-default (gap-audit S6, batch E) — the per-kind toggles are counted as reflected
in §8. The rows below are the global-pane-only items.

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Enable notifications (`enabled`) — global master | §11 Notifications | Implemented in batch R: global notification master (`notifications.master`, default on); per-bot opt-in toggles still gate delivery | reflected |
| Agent task complete (`agentTaskComplete`) — global | §11 | Per-bot equivalent reflected (§8); no global row | differs-by-design |
| Agent needs input (`agentNeedsInput`) — global | §11 | Per-bot equivalent reflected (§8); no global row | differs-by-design |
| Terminal bell (`terminalBell`) | §11 | No terminal surface | differs-by-design |
| Suppress when focused (`suppressWhenFocused`) | §11 | Implemented in batch R: `notifications.suppressWhenFocused`. Default false vs Orca’s true — reason recorded in batch X: delivery is already per-bot opt-in (default off) and suppression is window-wide, so an owner focused on another bot would miss the one alert they opted into; the toggle is on the 通知 pane | reflected |
| Notification sound (`customSoundId`) | §11 Sound | Implemented in batch R: notification sound picker (`notifications.soundId`) | reflected |
| Custom sound file (`customSoundPath`) | §11 Sound | Implemented in batch R: `notifications.customSoundPath` | reflected |
| Custom sound volume (`customSoundVolume`) | §11 Sound | Differs-by-design (batch R): Electron Notification exposes no volume control; the OS owns notification volume. | differs-by-design |
| Muted notification sources (`mutedNotificationSourceIds`) | §11 | Implemented in batch R: global muted-source list alongside the per-bot mute (§8) | reflected |
| Notify for hidden workspaces (`notifyHiddenWorkspaces`) | §11 | No workspaces | differs-by-design |
| Unread count on Dock icon (`dockUnreadBadge`) | §11 | Implemented in batch R: `notifications.dockBadge` toggle (default on; batch E’s always-on behaviour became a setting). per-use: register#badge | reflected |
| Send test notification | §11 | Implemented in batch R: test-notification button on the 通知 pane | reflected |
| Performance notices: disk almost full (`perfNoticesOff`) | §11 Perf notices | ADE performance notices; no equivalent surface | differs-by-design |
| Performance notices: hidden browser tabs (`perfNoticesOff`) | §11 Perf notices | No browser surface per-use: register#tabs | differs-by-design |

## §12 Browser

All items in Orca §12 belong to the in-app browser, which Manta does not have.

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Open links in app (`openLinksInApp`) | §12 Browser > Routing | No in-app browser; links open in the system browser | differs-by-design |
| Open links in background (`openLinksInAppInBackground`) | §12 Routing | No in-app browser | differs-by-design |
| Modifier inverts link routing (`openLinksInAppModifierInverts`) | §12 Routing | No in-app browser | differs-by-design |
| Terminal link actions (`terminalLinkActionPopoverEnabled`) | §12 Routing | No terminal/browser link popover per-use: register#popover | differs-by-design |
| Terminal link click behaviour (`terminalLinkClickBehavior`) | §12 Routing | No in-app browser | differs-by-design |
| Terminal URL middle-click behaviour (`terminalUrlMiddleClickBehavior`) | §12 Routing | No in-app browser | differs-by-design |
| Localhost worktree labels (`localhostWorktreeLabelsEnabled`) | §12 Routing | ADE worktrees | differs-by-design |
| SSH workspace routing (`browserSshWorkspaceRoutingEnabled`) | §12 Routing | No SSH workspaces/browser | differs-by-design |
| Client-hosted remote browser (`browserClientHostedRemoteEnabled`) | §12 Routing | No remote browser | differs-by-design |
| Browser profile scope (`browserProfileScope`) | §12 Profiles | No browser profiles | differs-by-design |
| Default browser profile per host (`browserDefaultProfileIdByHostId`) | §12 Profiles | No browser profiles | differs-by-design |
| Default zoom | §12 Browser | No in-app browser | differs-by-design |
| Home page | §12 Browser | No in-app browser | differs-by-design |
| Search engine | §12 Browser | No in-app browser per-use: register#search | differs-by-design |
| User agent | §12 Browser | No in-app browser | differs-by-design |
| Site permissions | §12 Browser | No in-app browser | differs-by-design |
| Memory saver idle hours (`browserMemorySaverHours`) | §12 Browser | No browser tabs per-use: register#tabs | differs-by-design |
| Browser guest worktree retention (`browserGuestWorktreeRetentionBudget`) | §12 Browser | No browser guests | differs-by-design |
| Browser extensions enabled (`browserExtensionsEnabled`) | §12 Extensions | No in-app browser | differs-by-design |
| Passwords: offer to save (`browserPasswordsOfferToSave`) | §12 Passwords | No in-app browser | differs-by-design |
| Passwords: fill requires re-auth (`browserPasswordsFillRequiresReauth`) | §12 Passwords | No in-app browser | differs-by-design |
| Agent browser use (`agentBrowserUseEnabled`) | §12 Browser use | Bots have no browser-driving surface in Manta | differs-by-design |

## §13 Git / Source Control / Tasks / Integrations

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Branch prefix strategy (`branchPrefix`) | §13 Git | Worker worktree branches are always `manta/<bot>/<id>` (host-managed convention, not settable) | differs-by-design |
| Custom branch prefix (`branchPrefixCustom`) | §13 Git | Same as above | differs-by-design |
| Refresh local base ref on worktree create (`refreshLocalBaseRefOnWorktreeCreate`) | §13 Git | Host-managed worktree creation; no setting | differs-by-design |
| Auto-rename branch from work (`autoRenameBranchFromWork`) | §13 Git | Worker branches are task-named by construction | differs-by-design |
| Keep local main up to date | §13 Git | ADE source-control surface | differs-by-design |
| Jira issue key casing (`jiraIssueKeyCasing`) | §13 Git/Tasks | No task providers | differs-by-design |
| Source Control view mode (`sourceControlViewMode`) | §13 Git | No source-control view | differs-by-design |
| Source Control group order (`sourceControlGroupOrder`) | §13 Git | No source-control view | differs-by-design |
| Compare against upstream (`sourceControlCompareAgainstUpstream`) | §13 Git | No source-control view | differs-by-design |
| PR auto-refresh cadence (`prAutoRefresh`) | §13 Git | No PR surface | differs-by-design |
| PR bot author overrides (`prBotAuthorOverrides`) | §13 Git | No PR surface | differs-by-design |
| Gitea API base URL (`giteaApiBaseUrl`) | §13 Git/Integrations | No hosted-git integration | differs-by-design |
| Git provider API budget | §13 Git | No hosted-git integration | differs-by-design |
| SC AI: enabled (`sourceControlAi.enabled`) | §13 Git > AI | Commit-message AI is an ADE surface | differs-by-design |
| SC AI: agent + custom command | §13 Git > AI | Same as above | differs-by-design |
| SC AI: model per agent | §13 Git > AI | Same as above | differs-by-design |
| SC AI: thinking level per model | §13 Git > AI | Same as above | differs-by-design |
| SC AI: instructions per operation | §13 Git > AI | Same as above | differs-by-design |
| SC AI: model overrides per operation | §13 Git > AI | Same as above | differs-by-design |
| SC AI: PR creation defaults | §13 Git > AI | No PR creation surface | differs-by-design |
| SC AI: action defaults & recipes | §13 Git > AI | ADE surface | differs-by-design |
| Default task view preset (`defaultTaskViewPreset`) | §13 Tasks | No Tasks surface (Bot Items are per-bot, §8) | differs-by-design |
| Default task source (`defaultTaskSource`) | §13 Tasks | No task providers | differs-by-design |
| Visible task providers (`visibleTaskProviders`) | §13 Tasks | No task providers (connectors excluded) | differs-by-design |
| Default repo selection (`defaultRepoSelection`) | §13 Tasks | No Tasks surface | differs-by-design |
| Default Linear team selection (`defaultLinearTeamSelection`) | §13 Tasks | No task providers | differs-by-design |
| Integrations pane (GitHub/Linear/Jira/GitLab…) | §13 Integrations | Excluded (no connectors) | differs-by-design |
| Linear agent skill | §13 Skills > Linear | Excluded (no connectors) | differs-by-design |

## §14 Voice / Dictation

All items in Orca §14 belong to the dictation surface, which Manta does not have (text-only chat UI).

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Voice/dictation enabled (`enabled`) | §14 Voice | No voice input | differs-by-design |
| Speech-to-text model (`sttModel`) | §14 | No voice input | differs-by-design |
| Model quality | §14 | No voice input | differs-by-design |
| Models directory (`modelsDir`) | §14 | No voice input | differs-by-design |
| Dictation language (`dictationLanguage`) | §14 | No voice input | differs-by-design |
| Dictation mode (`dictationMode`) | §14 | No voice input | differs-by-design |
| Remove filler words (`removeFillerWords`) | §14 | No voice input | differs-by-design |
| Confirm before inserting into terminal (`terminalConfirmBeforeInsert`) | §14 | No voice input/terminal | differs-by-design |
| Microphone device (`microphoneDeviceId`) | §14 | No voice input | differs-by-design |
| Unload model after idle (`unloadModelAfterMinutes`) | §14 | No voice input | differs-by-design |
| Stop after silence (`stopAfterSilenceSeconds`) | §14 | No voice input | differs-by-design |
| Speech GPU (`speechGpu`) | §14 | No voice input | differs-by-design |
| OpenAI transcription API key (`openAiApiKeyConfigured`) | §14 | No voice input | differs-by-design |
| OpenAI-compatible speech provider | §14 | No voice input | differs-by-design |
| Personal dictionary (`dictationTerms`) | §14 | No voice input | differs-by-design |
| Repo-name hint (`dictationRepoNameHint`) | §14 | No voice input | differs-by-design |
| AI cleanup of dictations (`aiCleanup`) | §14 | No voice input | differs-by-design |
| AI cleanup instructions (`aiCleanupInstructions`) | §14 | No voice input | differs-by-design |
| Correction word (`dictationCorrectionWord`) | §14 | No voice input | differs-by-design |

## §15 Mobile / Emulator / Remote hosts

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Orca Mobile enabled (`experimentalMobile`) | §15 Orca Mobile | No mobile client (no relay invariant) | differs-by-design |
| Mobile pairing connection mode (`mobilePairingConnectionMode`) | §15 | No pairing | differs-by-design |
| Mobile pairing custom address (`mobilePairingCustomAddress`) | §15 | No pairing | differs-by-design |
| Pairing interface (`runtimePairingInterface`) | §15 | No pairing | differs-by-design |
| Phone-fit PTY restore delay (`mobileAutoRestoreFitMs`) | §15 | No mobile/PTY surface | differs-by-design |
| Emulator enabled (`mobileEmulatorEnabled`) | §15 Mobile emulator | No emulator surface | differs-by-design |
| Emulator opening mode (`mobileEmulatorOpeningMode`) | §15 | No emulator surface | differs-by-design |
| Default emulator device (`mobileEmulatorDefaultDeviceUdid`) | §15 | No emulator surface | differs-by-design |
| Android SDK path (`androidSdkPath`) | §15 | No emulator surface | differs-by-design |
| SSH hosts | §15 SSH | Single local host by design (Mac mini resident) | differs-by-design |
| SSH remote CLI control | §15 SSH | No remote hosts | differs-by-design |
| Servers (paired runtime servers) | §15 Servers | No paired servers (no relay invariant) | differs-by-design |
| Active runtime environment (`activeRuntimeEnvironmentId`) | §15 Runtime environments | Local host only | differs-by-design |
| WSL hosts | §15 WSL hosts | macOS-only app | differs-by-design |

## §16 Plugins / Skills / MCP / Artifacts / Computer Use / Floating Workspace / Session history

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Plugin system enabled (`pluginSystemEnabled`) | §16 Plugins | No plugin system | differs-by-design |
| Disabled plugins (`disabledPlugins`) | §16 Plugins | No plugin system | differs-by-design |
| Plugin update policy (`pluginUpdatePolicy`) | §16 Plugins | No plugin system | differs-by-design |
| Dev plugin paths (`devPluginPaths`) | §16 Plugins | No plugin system | differs-by-design |
| Plugin consents / replacements / external host grants | §16 Plugins | No plugin system | differs-by-design |
| Plugin file-type suggestions (`pluginFileTypeSuggestions`) | §16 Plugins | No plugin system | differs-by-design |
| Plugin-declared settings (dynamic) | §16 Plugins | No plugin system; third-party plugin settings out of scope by construction | differs-by-design |
| MCP servers: host registry | §16 MCP servers | MCP サーバー host page: paste/manual add, enable, delete (batch K, G11 widened) | reflected |
| MCP servers: per-agent enable switch | §16 MCP servers | Reflected in Manta's shape: per-bot enablement of host servers （ホストの MCP サーバーを使う + per-bot own servers), honored at launch with live revocation | reflected |
| MCP servers: per-workspace enable switch | §16 MCP servers | No workspaces; per-bot is the Manta scope | differs-by-design |
| MCP servers: shared-process option | §16 MCP servers | Differs-by-design (batch R): the SDK/app-server transports spawn servers per session by construction; a shared-process toggle could not be honored. | differs-by-design |
| MCP servers: "In your agents" move | §16 MCP servers | Differs-by-design (batch R): writing MCP entries into agent config files contradicts the F3 config-mirror design (mirror sync owns those files). | differs-by-design |
| Artifact sharing (`artifactSharingEnabled`) | §16 Artifacts | Public artifact publishing is a relay/cloud surface | differs-by-design |
| Agent skill sharing (`agentSkillSharingEnabled`) | §16 Share skills | Skill publishing excluded (no relay) | differs-by-design |
| Computer Use | §16 Computer Use | No desktop-control surface for bots in Manta | differs-by-design |
| Floating Workspace enabled (`floatingTerminalEnabled`) | §16 Floating Workspace | Terminal surface | differs-by-design |
| Floating Workspace trigger location (`floatingTerminalTriggerLocation`) | §16 | Terminal surface | differs-by-design |
| Floating Workspace start directory / trusted dirs | §16 | Terminal surface | differs-by-design |
| Session history (`aiVaultSearch`) | §16 Session history | Manta journals are local per-bot records by design (no cloud index, no consent gate needed); no transcript-search settings surface per-use: register#search | differs-by-design |
| Stats / Usage pane | §16 Stats | Usage visibility reflected on account cards （使用量 blocks, batch J D6); no separate stats pane | reflected |

## §17 Workspace cleanup

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Clean up bot workspaces (`botWorkspaces.enabled`) | §17 Workspace cleanup | Finished-worktree auto-clean implemented (batch L, 1.4.288 port); judgement replaced by issue #118 — launch + hourly periodic sweep through `worktree-cleanup.ts`, gated by the `ワークツリーを自動で片付ける` toggle (default on) | reflected |
| Clean up merged workspaces (`merged.enabled`) | §17 | Worker worktrees whose every change is proven reflected in local main (squash included, by tree/diff match) are auto-cleaned (#118); ADE workspaces themselves remain differs-by-design | reflected |
| Clean up unchanged workspaces (`unchanged.enabled` + `afterDays`) | §17 | ADE workspaces | differs-by-design |
| Clean up inactive workspaces (`inactive.enabled` + `afterDays` + `action`) | §17 | ADE workspaces | differs-by-design |
| Clean up automation runs (`automationRuns.enabled`) | §17 | No workspace artifacts for runs (runs are journal threads) | differs-by-design |
| Clean up orchestration workers (`orchestrationWorkers.enabled`) | §17 | The sweeps cover finished worker worktrees (protections first; branch kept; #118) | reflected |
| Keep when (`keepWhen`) protection | §17 Protection | Parked prompts, active recovery, locks and explicit holds protect every worker tree. Ordinary cleanup requires proof of integration for changes and keeps ignored files. The owner's #118 exception discards unlanded and ignored files when all linked items are done. The branch stays and the verdict is recorded | reflected |
| Manual cleanup run & activity list | §17 Manual/Activity | Host ワーカー連携 → 片付け: manual run button, total usage + per-tree candidate/kept list with reasons (#118 report), and the sweep activity list; dispatch cards still show `worktreeCleaned`/`worktreeKeptReason` | reflected |

## §18 Per-project / repository settings

Manta's "projects" are per-bot worker destinations, not ADE project workspaces; most Orca
project-settings rows are therefore ADE-only. The bot-relevant rows are marked individually.

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Display name (`displayName`) | §18 Project > Identity | Implemented in batch R: project display name is editable (the folder-derived name is the default) | reflected |
| Project icon & color (`repoIcon`, `badgeColor`) | §18 Identity | Implemented in batch R: project icon & color are settable. per-use: register#badge | reflected |
| Hide from sidebar (`hiddenAt`) | §18 Sidebar | Projects do not appear in a sidebar per-use: register#sidebar | differs-by-design |
| Browser profile for new tabs (`browserProfileId`) | §18 Browser profile | No browser surface per-use: register#tabs | differs-by-design |
| Formatter command (`editorFormatter`) | §18 Formatter | No editor/format-on-save | differs-by-design |
| Default Jira project (`defaultJiraProject`) | §18 | No task providers | differs-by-design |
| GitHub account binding (`ghAccount`) | §18 | No hosted-git integration per project | differs-by-design |
| Keep fork up to date (`forkSyncMode`) | §18 | ADE repo management | differs-by-design |
| Project runtime (`projectHostSetupMethod`) | §18 | macOS local only | differs-by-design |
| Workspace hooks: setup script | §18 Hooks | Workers do not run workspace setup hooks (bot homes/projects model has no hook step) | differs-by-design |
| Workspace hooks: archive script | §18 Hooks | Same as above | differs-by-design |
| When to run setup (`hookSettings` policy) | §18 Hooks | Same as above | differs-by-design |
| Wait for setup to complete | §18 Hooks | Same as above | differs-by-design |
| Command source (`hookSettings` source) | §18 Hooks | Same as above | differs-by-design |
| Custom GitHub issue command | §18 Hooks | No issue integration | differs-by-design |
| Worktree base ref (`worktreeBaseRef`) / base path (`worktreeBasePath`) | §18 Worktrees | Implemented in batch R: per-project base-ref choice for worker worktrees | reflected |
| Sparse checkout presets | §18 Worktrees | ADE worktree feature | differs-by-design |
| Per-project workspace cleanup policy | §18 Workspace cleanup | No per-project cleanup policy (global sweep only) | differs-by-design |
| Per-project source-control AI overrides | §18 AI | No SC AI surface | differs-by-design |
| Per-project MCP config | §18 MCP | MCP scope in Manta is host + per-bot, not per-project | differs-by-design |
| Agent workspace trust decision (`agentWorkspaceTrust`) | §18 | No trust-prompt concept (see §7 workspace trust) | differs-by-design |
| External worktree visibility per project | §18 | ADE worktrees | differs-by-design |
| Project environment variables & secrets | §18 Environment & secrets | Per-Bot → プロジェクト → ProjectEnvEditor: env values + Keychain secret declarations (name/service/account/required), injected via process env only (batch L, F8). AWS/1Password sources excluded with recorded reasons | reflected |
| Dictation terms per repo (`dictationTerms`) | §18 Voice | No voice input | differs-by-design |
| Remove project / Remove checkout | §18 Danger | Per-Bot → プロジェクト → 削除 (removes the registration; files untouched) | reflected |
| Multi-repo project group hooks / upgrade | §18 | No multi-repo project concept | differs-by-design |

## §19 Privacy / Telemetry / Diagnostics

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Share anonymous usage data (`telemetry.optedIn`) | §19 Privacy | Manta collects no telemetry at all — there is nothing to consent to | differs-by-design |
| Diagnostics bundle (create/send, redacted) | §19 Privacy > Diagnostics | Implemented in batch R: redacted diagnostics export on the Manta について page | reflected |
| Privacy policy (link) | §19 Privacy | Differs-by-design (batch R): there is no external policy page to link; the About page states the no-telemetry fact directly instead. | differs-by-design |
| Developer permissions pane | §19 Developer permissions | ADE developer capabilities surface | differs-by-design |
| Delete account (Orca account) | §19 Advanced | No cloud account exists | differs-by-design |
| Uninstall Orca | §19 Advanced | OS-level operation, not an in-app Manta setting | differs-by-design |

## §20 Updates

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Automatic updates mode (`automaticUpdateMode`) | §20 Updates | Manta has no self-updater at all (packaging is manual, ad-hoc signed); there is no update channel to configure. Expected home: host この Mac (beside CLI updates) if an updater is ever adopted | missing-bot-relevant |
| Update delay days (`updateDelayDays`) | §20 Updates | Differs-by-design (batch R): moot — Manta has no self-updater (see the automatic-updates row, an owner decision). | differs-by-design |
| Check for agent CLI updates (`checkAgentCliUpdates`) | §20 (dup of §7) | Reflected (§7) | reflected |

## §21 Advanced / Network / Developer

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| HTTP proxy URL (`httpProxyUrl`) | §21 Advanced > Network | Implemented in batch R: app-level proxy URL (host network settings) | reflected |
| Proxy bypass rules (`httpProxyBypassRules`) | §21 Network | Implemented in batch R: proxy bypass rules (host network settings) | reflected |
| Node.js distribution mirror URL (`nodeDistMirrorUrl`) | §21 Network | For Orca's SSH/WSL server installs; no remote installs in Manta | differs-by-design |
| HTTP/1.1 compatibility mode (`electronHttp1CompatibilityMode`) | §21 Network | Absent | reflected |
| Settings host scope picker | §21 Settings header | Single-host app | differs-by-design |
| DevTools pane | §21 Dev | No in-app DevTools/diagnostics pane | reflected |
| Advanced pane misc. rows | §21 Advanced | Internal ADE rows without a settings key; nothing to mirror | differs-by-design |

## §22 Experimental / feature flags

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Pet (`experimentalPet`) | §22 Experimental | Cosmetic ADE companion | differs-by-design |
| Agents view / Activity (`experimentalActivity`) | §22 | ADE activity feed; Manta's needs-you lives in the Bot panel by design per-use: register#panel | differs-by-design |
| Agent Dashboard pop-out (`experimentalAgentDashboardPopout`) | §22 | ADE dashboard | differs-by-design |
| Agent Dashboard mode (`experimentalAgentDashboardMode`) | §22 | ADE dashboard | differs-by-design |
| Agent Dashboard: show idle column (`experimentalAgentDashboardShowIdle`) | §22 | ADE dashboard | differs-by-design |
| App rail (`experimentalAppRail`) | §22 | ADE navigation experiment | differs-by-design |
| Activity Center (`experimentalActivityCenter`) | §22 | Manta's equivalent (needs-you in the panel + dock badge) is built-in, not an experiment per-use: register#panel, register#badge | differs-by-design |
| Terminal attention (`experimentalTerminalAttention`) | §22 | Terminal surface Premise changed (batch X): Orca removed this setting in the v1.4.215+ delta — the item no longer exists upstream, so the ADE-only disposition is moot. | differs-by-design |
| Agent sleep / hibernation (`experimentalAgentHibernation`) | §22 | Terminal-session hibernation; the bot analogue (idle stop) is tracked in §4 | differs-by-design |
| Hibernation idle time (`agentHibernationIdleMs`) | §22 | Same as above | differs-by-design |
| New worktree card style (`experimentalNewWorktreeCardStyle`) | §22 | ADE worktree cards | differs-by-design |
| Orchestration panel (`experimentalOrchestrationPanel`) | §22 | Worker/dispatch views are built into the Bot panel （アクティビティ） — behaviour present, no experiment flag | reflected |
| Shared Codex servers (`experimentalSharedCodexServers`) | §22 | Per-bot app-server processes by the separation design | differs-by-design |
| Rust terminal host (`experimentalRustTerminalHost`) | §22 | Terminal surface | differs-by-design |
| Plugin isolated frames (`experimentalPluginIsolatedFrames`) | §22 | No plugin system | differs-by-design |
| Ephemeral VMs (`experimentalEphemeralVms`) | §22 | No VM provisioning | differs-by-design |
| WSL hosts (`experimentalWslHosts`) | §22 | macOS-only | differs-by-design |
| Orca Mobile (`experimentalMobile`) | §22 | See §15 | differs-by-design |
| Floating Workspace (`floatingTerminalEnabled`) | §22 | See §16 | differs-by-design |
| Hidden experimental group | §22 | Meta-surface for opt-in experiments; nothing to mirror | differs-by-design |

## §23 Store-only / internal keys (Orca §23)

These are not user-facing settings in Orca (migration guards, dismissal stamps, cached state,
counters, internal kill switches, per-bot record internals). They are listed so they are not
mistaken for gaps; none of them is implementation work for Manta.

| Orca item group | Orca location | Manta status | Class |
|---|---|---|---|
| One-shot migration guards (`*DefaultedOn`, `*Migrated`, …) | §23 | Internal to Orca's store evolution | differs-by-design |
| Dismissal / offer stamps | §23 | Internal | differs-by-design |
| Retired-but-accepted keys (`antigravityServerAutoUpdateEnabled`, `antigravityGoogleSignIn`, …) | §23 | Retired in Orca itself ("no longer read") | differs-by-design |
| Legacy keys (`experimentalSidekick`, `artifactsEnabled`, `rightSidebarOpenByDefault`, …) | §23 | Legacy aliases per-use: register#sidebar | differs-by-design |
| Cached/runtime state (`workspaceDirHistory`, project caches, telemetry cohorts/counters, account-switch internals) | §23 | Internal state, not settings | differs-by-design |
| Terminal kill switches with no Settings row (`terminalHiddenViewParking`, …) | §23 | Terminal surface internals | differs-by-design |
| Per-bot record internals (`avatarRevision`, `itemsSeen`, `importedFrom`, `firstRun`, …) | §23 | Record internals; Manta has its own record fields (see reverse list) | differs-by-design |

## §24 Keyboard shortcuts (Settings > Shortcuts — 105 commands)

Manta has **no shortcuts settings page and no rebinding**: its keys are fixed (composer Enter/IME
handling, prompt recall, approval Enter/Esc and question digits from batch J, panel/sidebar keys).
Orca's commands are grouped below; ADE-surface commands (Terminal Panes, Editors, Browser,
File Explorer, Tabs, worktree navigation) are differs-by-design individually, and the bot/chat-relevant
ones are marked individually.

| Orca item | Orca location | Manta status | Class |
|---|---|---|---|
| Find in chat (`chat.find`) | §24 Shortcuts (Chat) | Implemented in batch R: find-in-chat on Cmd+F. per-use: register#shortcuts | reflected |
| Switch between Chat UI and terminal (`terminal.toggleNativeChat`) | §24 (Chat) | Chat-only app | differs-by-design |
| Back to Items (`botItem.back`) | §24 (Bots) | Bot Items exist; no keyboard back navigation | reflected |
| Next item (`botItem.next`) | §24 (Bots) | No keyboard item navigation | reflected |
| Previous item (`botItem.previous`) | §24 (Bots) | No keyboard item navigation | reflected |
| Open Settings (`app.settings`) | §24 (Global) | Settings opens by click only; no Cmd+, binding | reflected |
| Force Reload (`app.forceReload`) | §24 (Global) | Dev-oriented reload; not exposed | differs-by-design |
| Search Settings (`settings.search`) | §24 (Settings) | Manta settings have no search box at all | reflected |
| Search this page (`page.search`) | §24 (Global) | No page search | reflected |
| Search everything (`worktree.palette`) | §24 (Global) | ADE command palette over worktrees per-use: register#search | differs-by-design |
| Toggle Sidebar (`sidebar.left.toggle`) | §24 (Global) | No key binding for the sidebar | reflected |
| Toggle Right Sidebar (`sidebar.right.toggle`) | §24 (Global) | Panel toggles by click (header PanelRight); no key binding | reflected |
| Show Explorer (`sidebar.explorer.toggle`) | §24 (Global) | No file explorer per-use: register#sidebar | differs-by-design |
| Show Search (`sidebar.search.toggle`) | §24 (Global) | ADE sidebar search panel (Manta's sidebar bot-search is a field, not a keybound panel) per-use: register#sidebar, register#panel, register#search | differs-by-design |
| Show Source Control (`sidebar.sourceControl.toggle`) | §24 (Global) | No source-control view per-use: register#sidebar | differs-by-design |
| Show Checks (`sidebar.checks.toggle`) | §24 (Global) | ADE surface per-use: register#sidebar | differs-by-design |
| Show Ports (`sidebar.ports.toggle`) | §24 (Global) | ADE surface per-use: register#sidebar | differs-by-design |
| Collapse / Expand All Projects (`sidebar.projects.toggleCollapse`) | §24 (Global) | ADE sidebar projects per-use: register#sidebar | differs-by-design |
| Toggle Child Workspaces (`sidebar.childWorkspaces.toggle`) | §24 (Global) | ADE workspaces per-use: register#sidebar | differs-by-design |
| Toggle Sleeping Workspaces (`sidebar.sleepingWorkspaces.toggle`) | §24 (Global) | ADE workspaces per-use: register#sidebar | differs-by-design |
| Focus worktree list (`sidebar.focusWorktreeList`) | §24 (Global) | ADE worktrees per-use: register#sidebar | differs-by-design |
| Create worktree (`workspace.create`) | §24 (Global) | ADE workspaces | differs-by-design |
| Delete Selected Workspace (`workspace.delete`) | §24 (Global) | ADE workspaces | differs-by-design |
| Rename worktree (`workspace.rename`) | §24 (Global) | ADE workspaces | differs-by-design |
| Select Workspace 1–9 (`workspace.selectByIndex`) | §24 (Global) | ADE workspaces | differs-by-design |
| Next worktree (`worktree.navigateDown`) | §24 (Global) | ADE worktrees | differs-by-design |
| Previous worktree (`worktree.navigateUp`) | §24 (Global) | ADE worktrees | differs-by-design |
| Worktree History Back (`worktree.history.back`) | §24 (Global) | ADE worktrees | differs-by-design |
| Worktree History Forward (`worktree.history.forward`) | §24 (Global) | ADE worktrees | differs-by-design |
| Go to File (`worktree.quickOpen`) | §24 (Global) | ADE files | differs-by-design |
| Toggle Workspace Board (`workspace.openBoard`) | §24 (Global) | ADE workspaces | differs-by-design |
| Toggle Agent Dashboard (`dashboard.toggle`) | §24 (Global) | ADE dashboard | differs-by-design |
| Open Plugins (`view.plugins`) | §24 (Global) | No plugin system | differs-by-design |
| Open Tasks (`view.tasks`) | §24 (Global) | No Tasks surface | differs-by-design |
| Dictation (`voice.dictation`) | §24 (Global) | No voice input | differs-by-design |
| Toggle Floating Terminal (`floatingTerminal.toggle`) | §24 (Global) | No floating terminal | differs-by-design |
| Maximize Floating Workspace Panel (`floatingWorkspace.maximize`) | §24 (Global) | No floating workspace per-use: register#panel | differs-by-design |
| Minimize Floating Workspace Panel (`floatingWorkspace.minimize`) | §24 (Global) | No floating workspace per-use: register#panel | differs-by-design |
| Zoom In (`zoom.in`) | §24 (Global) | No app zoom keys/settings | reflected |
| Zoom Out (`zoom.out`) | §24 (Global) | Same as above | reflected |
| Reset Size (`zoom.reset`) | §24 (Global) | Same as above | reflected |
| New agent tab (`tab.newAgent`) | §24 (Tabs) | No ADE tabs per-use: register#tabs | differs-by-design |
| New browser tab (`tab.newBrowser`) | §24 (Tabs) | No browser tabs per-use: register#tabs | differs-by-design |
| New browser tab in right split (`tab.newBrowserSplitRight`) | §24 (Tabs) | No browser tabs per-use: register#tabs | differs-by-design |
| New markdown tab (`tab.newMarkdown`) | §24 (Tabs) | No editor tabs per-use: register#tabs | differs-by-design |
| Open markdown tab (`tab.openMarkdown`) | §24 (Tabs) | No editor tabs per-use: register#tabs | differs-by-design |
| New mobile emulator tab (`tab.newSimulator`) | §24 (Tabs) | No emulator per-use: register#tabs | differs-by-design |
| New terminal tab (`tab.newTerminal`) | §24 (Tabs) | No terminal tabs per-use: register#tabs | differs-by-design |
| Close active tab (`tab.close`) | §24 (Tabs) | No ADE tabs per-use: register#tabs | differs-by-design |
| Close all editor tabs (`tab.closeAll`) | §24 (Tabs) | No editor tabs per-use: register#tabs | differs-by-design |
| Move active tab left (`tab.moveLeft`) | §24 (Tabs) | No ADE tabs per-use: register#tabs | differs-by-design |
| Move active tab right (`tab.moveRight`) | §24 (Tabs) | No ADE tabs per-use: register#tabs | differs-by-design |
| Rename active tab (`tab.rename`) | §24 (Tabs) | No ADE tabs per-use: register#tabs | differs-by-design |
| Reopen closed tab (`tab.reopenClosed`) | §24 (Tabs) | No ADE tabs per-use: register#tabs | differs-by-design |
| Next tab, all types (`tab.nextAllTypes`) | §24 (Tab Navigation) | No ADE tabs per-use: register#tabs | differs-by-design |
| Next tab, same type (`tab.nextSameType`) | §24 (Tab Navigation) | No ADE tabs per-use: register#tabs | differs-by-design |
| Previous tab, all types (`tab.previousAllTypes`) | §24 (Tab Navigation) | No ADE tabs per-use: register#tabs | differs-by-design |
| Previous tab, same type (`tab.previousSameType`) | §24 (Tab Navigation) | No ADE tabs per-use: register#tabs | differs-by-design |
| Previous recent tab (`tab.previousRecent`) | §24 (Tab Navigation) | No ADE tabs per-use: register#tabs | differs-by-design |
| Next terminal tab (`tab.nextTerminal`) | §24 (Tab Navigation) | No terminal tabs per-use: register#tabs | differs-by-design |
| Previous terminal tab (`tab.previousTerminal`) | §24 (Tab Navigation) | No terminal tabs per-use: register#tabs | differs-by-design |
| Select Tab 1–9 (`tab.selectByIndex`) | §24 (Tab Navigation) | No ADE tabs per-use: register#tabs | differs-by-design |
| Toggle Quick Commands menu (`tab.openQuickCommandsMenu`) | §24 (Quick Commands) | No quick-commands surface per-use: register#tabs, register#menu | differs-by-design |
| Clear Pane Title (`terminal.clearPaneTitle`) | §24 (Terminal Panes) | No terminal panes | differs-by-design |
| Clear active pane (`terminal.clear`) | §24 (Terminal Panes) | No terminal panes | differs-by-design |
| Close active pane (`terminal.closePane`) | §24 (Terminal Panes) | No terminal panes | differs-by-design |
| Copy Session ID (`terminal.copySessionId`) | §24 (Terminal Panes) | No terminal panes | differs-by-design |
| Copy terminal selection (`terminal.copySelection`) | §24 (Terminal Panes) | No terminal panes | differs-by-design |
| Equalize pane sizes (`terminal.equalizePaneSizes`) | §24 (Terminal Panes) | No terminal panes | differs-by-design |
| Expand / collapse pane (`terminal.expandPane`) | §24 (Terminal Panes) | No terminal panes | differs-by-design |
| Focus next pane (`terminal.focusNextPane`) | §24 (Terminal Panes) | No terminal panes | differs-by-design |
| Focus previous pane (`terminal.focusPreviousPane`) | §24 (Terminal Panes) | No terminal panes | differs-by-design |
| Paste into terminal (`terminal.paste`) | §24 (Terminal Panes) | No terminal panes | differs-by-design |
| Search active pane (`terminal.search`) | §24 (Terminal Panes) | No terminal panes per-use: register#search | differs-by-design |
| Select all terminal text (`terminal.selectAll`) | §24 (Terminal Panes) | No terminal panes | differs-by-design |
| Set Title… (`terminal.setTitle`) | §24 (Terminal Panes) | No terminal panes | differs-by-design |
| Switch input source (`terminal.switchInputSource`) | §24 (Terminal Panes) | No terminal panes | differs-by-design |
| Add Review Note (`editor.addReviewNote`) | §24 (Editors) | No editor/review surface | differs-by-design |
| Copy Context (`editor.copyContext`) | §24 (Editors) | No editor | differs-by-design |
| Find in editor (`editor.find`) | §24 (Editors) | No editor | differs-by-design |
| Replace in editor (`editor.replace`) | §24 (Editors) | No editor | differs-by-design |
| Save File (`editor.save`) | §24 (Editors) | No editor | differs-by-design |
| Go to Next Change (`editor.nextChange`) | §24 (Editors) | No editor/diff | differs-by-design |
| Go to Previous Change (`editor.previousChange`) | §24 (Editors) | No editor/diff | differs-by-design |
| Show Markdown Preview (`editor.markdownPreview`) | §24 (Editors) | No editor | differs-by-design |
| Toggle Changes View (`editor.toggleChangesView`) | §24 (Editors) | No editor/diff | differs-by-design |
| Toggle Word Wrap (`editor.toggleWordWrap`) | §24 (Editors) | No editor | differs-by-design |
| Annotate Page Element (`browser.annotateElement`) | §24 (Browser) | No in-app browser | differs-by-design |
| Find in Browser (`browser.find`) | §24 (Browser) | No in-app browser | differs-by-design |
| Focus Browser Address Bar (`browser.focusAddressBar`) | §24 (Browser) | No in-app browser | differs-by-design |
| Grab Page Element (`browser.grabElement`) | §24 (Browser) | No in-app browser | differs-by-design |
| Go Back in Browser (`browser.back`) | §24 (Browser) | No in-app browser | differs-by-design |
| Go Forward in Browser (`browser.forward`) | §24 (Browser) | No in-app browser | differs-by-design |
| Hard Reload Browser Page (`browser.hardReload`) | §24 (Browser) | No in-app browser | differs-by-design |
| Reload Browser Page (`browser.reload`) | §24 (Browser) | No in-app browser | differs-by-design |
| Show Browser History (`browser.showHistory`) | §24 (Browser) | No in-app browser | differs-by-design |
| Copy file path (`fileExplorer.copyPath`) | §24 (File Explorer) | No file explorer | differs-by-design |
| Copy relative file path (`fileExplorer.copyRelativePath`) | §24 (File Explorer) | No file explorer | differs-by-design |
| Delete file (`fileExplorer.delete`) | §24 (File Explorer) | No file explorer | differs-by-design |
| Redo file operation (`fileExplorer.redo`) | §24 (File Explorer) | No file explorer | differs-by-design |
| Undo file operation (`fileExplorer.undo`) | §24 (File Explorer) | No file explorer | differs-by-design |
| Toggle dotfiles (`fileExplorer.toggleDotfiles`) | §24 (File Explorer) | No file explorer | differs-by-design |
| Send Review Notes to Agent (`sourceControl.sendReviewNotes`) | §24 (Global) | No review surface | differs-by-design |

---

## Reverse: Manta settings with no Orca counterpart

From `audit-manta-settings.md`'s Manta-specific list, plus items found during classification.
Each is justified by Manta's design unless noted.

| Manta item | Manta location | Justified? |
|---|---|---|
| First-class account management （アカウント page: named accounts per provider, create/delete, per-account login, NO active-account pointer) | Host settings → アカウント | Yes — the core physical-separation invariant; Orca's bots ride on detected CLI logins, Manta's accounts are the product |
| Per-account Antigravity sign-in method （サインイン方法 radio, sealed Gemini API key store, GCP project/location on `account.json.agyAuth`) | アカウント → LoginPanel | Yes — a consequence of per-account agy homes; Orca keeps this on its single detected login |
| Account config-mirror state + 再同期 action | アカウント → AccountCard | Yes — needed only because account homes are physically separated copies |
| Per-account usage block placement （使用量 on the account card) | アカウント → AccountCard | Yes — the usage data itself has an Orca counterpart (Stats pane); the placement follows Manta's account records |
| Chat permission factory default `ask` (vs Orca `full-access`) | チャットの既定 | Yes — recorded deviation for unattended resident bots |
| Bot import provenance (`importedFrom` record + re-read/更新 flow) | Creation dialog → インポート | Yes — Manta's record shape for the OpenClaw/Hermes/OpenBot import (batch I) |
| Project secret declarations (Keychain service/account/required rows) | Per-Bot → プロジェクト → ProjectEnvEditor | Yes — Manta's F8 shape; Orca's counterpart stores grants against a vault, Manta declares against the OS Keychain |
| Per-bot worker definitions (name/agent/account/model/permission/placement rows) | Per-Bot → ワーカー | Yes — Orca dispatches workers ad hoc; Manta's per-bot worker definitions are its orchestration record (batch K) |
| Group rooms: reply mode （全員が応答/メンションのみ/\<Bot\>のみ） | Group room header | Yes — group-chat surface setting with no Orca settings counterpart row (batch K, G15) |
| Schedule `missedRunGraceMinutes` persisted but not UI-exposed | `schedules.json` | **Resolved (batch R)**: the schedule form now exposes the grace in minutes (取りこぼしの猶予）; counted above as reflected (§10) |
| Schedule `origin` (owner/bot/import) shown only as a row label | Per-Bot → スケジュール | Yes — provenance display, not a setting |
| UI-state stores: `sidebarWidth`/`panelWidth` in host `settings.json`; `localStorage` keys `manta.bots.panelClosed` / `manta.bots.lastSelected` / `manta.bots.lastAgent` / `manta.composer.drafts` | Sidebar/panel/composer | Yes — same facts Orca persists in its own UI state; Manta's store choices only |
| Keep-awake default `off` (Orca's legacy default maps to Auto) | この Mac → スリープ防止 | Yes — conservative default for a resident app; the setting itself is reflected (§7) |
