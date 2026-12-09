"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
/** The window's current zoom level, stepped by the zoom bridge methods. */
let zoomLevel = 0;
const api = {
    version: '0.0.1',
    listBots: () => electron_1.ipcRenderer.invoke('bots:list'),
    createBot: (input) => electron_1.ipcRenderer.invoke('bots:create', input),
    deleteBot: (botName) => electron_1.ipcRenderer.invoke('bots:delete', botName),
    renameBot: (botName, newName) => electron_1.ipcRenderer.invoke('bots:rename', botName, newName),
    setBotModel: (botName, model) => electron_1.ipcRenderer.invoke('bots:setModel', botName, model),
    setBotEffort: (botName, effort) => electron_1.ipcRenderer.invoke('bots:setEffort', botName, effort),
    getSidebarWidth: () => electron_1.ipcRenderer.invoke('app:getSidebarWidth'),
    setSidebarWidth: (width) => electron_1.ipcRenderer.invoke('app:setSidebarWidth', width),
    getPanelWidth: () => electron_1.ipcRenderer.invoke('app:getPanelWidth'),
    setPanelWidth: (width) => electron_1.ipcRenderer.invoke('app:setPanelWidth', width),
    getAgentSettings: (kind) => electron_1.ipcRenderer.invoke('app:getAgentSettings', kind),
    setAgentSettings: (kind, patch) => electron_1.ipcRenderer.invoke('app:setAgentSettings', kind, patch),
    getDefaultAgent: () => electron_1.ipcRenderer.invoke('app:getDefaultAgent'),
    setDefaultAgent: (kind) => electron_1.ipcRenderer.invoke('app:setDefaultAgent', kind),
    getBotsEnabled: () => electron_1.ipcRenderer.invoke('app:getBotsEnabled'),
    setBotsEnabled: (enabled) => electron_1.ipcRenderer.invoke('app:setBotsEnabled', enabled),
    getNotificationSettings: () => electron_1.ipcRenderer.invoke('app:getNotificationSettings'),
    setNotificationSettings: (patch) => electron_1.ipcRenderer.invoke('app:setNotificationSettings', patch),
    sendTestNotification: () => electron_1.ipcRenderer.invoke('notifications:test'),
    getChatBehavior: () => electron_1.ipcRenderer.invoke('app:getChatBehavior'),
    setChatBehavior: (patch) => electron_1.ipcRenderer.invoke('app:setChatBehavior', patch),
    getHostAppearance: () => electron_1.ipcRenderer.invoke('app:getHostAppearance'),
    setHostAppearance: (patch) => electron_1.ipcRenderer.invoke('app:setHostAppearance', patch),
    getLanguage: () => electron_1.ipcRenderer.invoke('app:getLanguage'),
    setLanguage: (language) => electron_1.ipcRenderer.invoke('app:setLanguage', language),
    onLocaleChanged: (callback) => {
        const handler = (_event, locale) => callback(locale);
        electron_1.ipcRenderer.on('app:locale-changed', handler);
        return () => electron_1.ipcRenderer.removeListener('app:locale-changed', handler);
    },
    getUsagePercentageDisplay: () => electron_1.ipcRenderer.invoke('app:getUsagePercentageDisplay'),
    setUsagePercentageDisplay: (mode) => electron_1.ipcRenderer.invoke('app:setUsagePercentageDisplay', mode),
    getProxySettings: () => electron_1.ipcRenderer.invoke('app:getProxySettings'),
    setProxySettings: (patch) => electron_1.ipcRenderer.invoke('app:setProxySettings', patch),
    getPromptCacheSettings: () => electron_1.ipcRenderer.invoke('app:getPromptCacheSettings'),
    setPromptCacheSettings: (patch) => electron_1.ipcRenderer.invoke('app:setPromptCacheSettings', patch),
    getHttp1Compatibility: () => electron_1.ipcRenderer.invoke('app:getHttp1Compatibility'),
    setHttp1Compatibility: (enabled) => electron_1.ipcRenderer.invoke('app:setHttp1Compatibility', enabled),
    getIdleStopMinutes: () => electron_1.ipcRenderer.invoke('app:getIdleStopMinutes'),
    setIdleStopMinutes: (minutes) => electron_1.ipcRenderer.invoke('app:setIdleStopMinutes', minutes),
    reorderAccounts: (provider, names) => electron_1.ipcRenderer.invoke('accounts:reorder', provider, names),
    setBotIdleStop: (botName, minutes) => electron_1.ipcRenderer.invoke('bots:setIdleStop', botName, minutes),
    setBotIdleCompaction: (botName, on) => electron_1.ipcRenderer.invoke('bots:setIdleCompaction', botName, on),
    setBotAvatarColor: (botName, color) => electron_1.ipcRenderer.invoke('bots:setAvatarColor', botName, color),
    setBotItemsStaleDays: (botName, days) => electron_1.ipcRenderer.invoke('bots:setItemsStaleDays', botName, days),
    getBotSoul: (botName) => electron_1.ipcRenderer.invoke('bots:getSoul', botName),
    setBotSoul: (botName, text) => electron_1.ipcRenderer.invoke('bots:setSoul', botName, text),
    listAllSchedules: () => electron_1.ipcRenderer.invoke('schedules:listAll'),
    listAllScheduleRuns: () => electron_1.ipcRenderer.invoke('schedules:listAllRuns'),
    cleanupWorkersNow: () => electron_1.ipcRenderer.invoke('workers:cleanupNow'),
    listCleanupActivity: () => electron_1.ipcRenderer.invoke('workers:cleanupActivity'),
    getSessionActivity: (botName) => electron_1.ipcRenderer.invoke('session:activity', botName),
    exportDiagnostics: () => electron_1.ipcRenderer.invoke('app:exportDiagnostics'),
    openDevTools: () => electron_1.ipcRenderer.invoke('app:openDevTools'),
    setBotPaused: (botName, paused) => electron_1.ipcRenderer.invoke('bots:setPaused', botName, paused),
    setBotPermissionMode: (botName, choice) => electron_1.ipcRenderer.invoke('bots:setPermissionMode', botName, choice),
    setSessionPermissionMode: (botName, choice) => electron_1.ipcRenderer.invoke('session:setPermissionMode', botName, choice),
    clearSessionPermissionMode: (botName) => electron_1.ipcRenderer.invoke('session:clearPermissionMode', botName),
    getChatPermission: () => electron_1.ipcRenderer.invoke('app:getChatPermission'),
    setChatPermission: (choice) => electron_1.ipcRenderer.invoke('app:setChatPermission', choice),
    getAgentAvailability: (kind) => electron_1.ipcRenderer.invoke('agents:availability', kind),
    installAgent: (kind) => electron_1.ipcRenderer.invoke('agents:install', kind),
    setBotAvatar: (botName, avatar) => electron_1.ipcRenderer.invoke('bots:setAvatar', botName, avatar),
    pickAvatarSource: (botName) => electron_1.ipcRenderer.invoke('bots:pickAvatarSource', botName),
    saveBotAvatarUpload: (botName, bytes) => electron_1.ipcRenderer.invoke('bots:saveAvatarUpload', botName, bytes),
    getBotAvatarData: (botName) => electron_1.ipcRenderer.invoke('bots:avatarData', botName),
    setBotOrder: (names) => electron_1.ipcRenderer.invoke('bots:setOrder', names),
    getChatAppearance: () => electron_1.ipcRenderer.invoke('app:getAppearance'),
    setChatAppearance: (patch) => electron_1.ipcRenderer.invoke('app:setAppearance', patch),
    setBotNotifications: (botName, patch) => electron_1.ipcRenderer.invoke('bots:setNotifications', botName, patch),
    setBotNotificationsMuted: (botName, muted) => electron_1.ipcRenderer.invoke('bots:setNotificationsMuted', botName, muted),
    kickoffBot: (botName) => electron_1.ipcRenderer.invoke('bots:kickoff', botName),
    getHistory: (botName) => electron_1.ipcRenderer.invoke('bots:history', botName),
    setBotAccount: (botName, accountName) => electron_1.ipcRenderer.invoke('bots:setAccount', botName, accountName),
    startLogin: (botName) => electron_1.ipcRenderer.invoke('bots:login', botName),
    sendLoginInput: (botName, text) => electron_1.ipcRenderer.invoke('bots:loginInput', botName, text),
    cancelLogin: (botName) => electron_1.ipcRenderer.invoke('bots:loginCancel', botName),
    listAccounts: () => electron_1.ipcRenderer.invoke('accounts:list'),
    createAccount: (input) => electron_1.ipcRenderer.invoke('accounts:create', input),
    deleteAccount: (target) => electron_1.ipcRenderer.invoke('accounts:delete', target),
    startAccountLogin: (target) => electron_1.ipcRenderer.invoke('accounts:login', target),
    sendAccountLoginInput: (target, text) => electron_1.ipcRenderer.invoke('accounts:loginInput', target, text),
    cancelAccountLogin: (target) => electron_1.ipcRenderer.invoke('accounts:loginCancel', target),
    refreshAccountConfig: (target) => electron_1.ipcRenderer.invoke('accounts:refreshConfig', target),
    setAccountDisplayName: (target, label) => electron_1.ipcRenderer.invoke('accounts:setDisplayName', target, label),
    setAgyAuth: (target, patch) => electron_1.ipcRenderer.invoke('accounts:setAgyAuth', target, patch),
    setAgyApiKey: (target, apiKey) => electron_1.ipcRenderer.invoke('accounts:setAgyApiKey', target, apiKey),
    clearAgyApiKey: (target) => electron_1.ipcRenderer.invoke('accounts:clearAgyApiKey', target),
    checkCliUpdates: () => electron_1.ipcRenderer.invoke('agents:updateCheck'),
    runCliUpdate: (kind) => electron_1.ipcRenderer.invoke('agents:runUpdate', kind),
    getHostIntegration: () => electron_1.ipcRenderer.invoke('app:getHostIntegration'),
    setComputerAwakeMode: (mode) => electron_1.ipcRenderer.invoke('app:setComputerAwakeMode', mode),
    setCliUpdateChecks: (enabled) => electron_1.ipcRenderer.invoke('app:setCliUpdateChecks', enabled),
    sendMessage: (botName, text, attachments) => electron_1.ipcRenderer.invoke('session:send', botName, text, attachments),
    steerMessage: (botName, text, attachments) => electron_1.ipcRenderer.invoke('session:steer', botName, text, attachments),
    stopTurn: (botName) => electron_1.ipcRenderer.invoke('session:stop', botName),
    removeQueued: (botName, id) => electron_1.ipcRenderer.invoke('session:removeQueued', botName, id),
    steerQueued: (botName, id) => electron_1.ipcRenderer.invoke('session:steerQueued', botName, id),
    editQueued: (botName, id, text) => electron_1.ipcRenderer.invoke('session:editQueued', botName, id, text),
    reorderQueued: (botName, ids) => electron_1.ipcRenderer.invoke('session:reorderQueued', botName, ids),
    sendAllQueued: (botName) => electron_1.ipcRenderer.invoke('session:sendAllQueued', botName),
    releaseQueue: (botName) => electron_1.ipcRenderer.invoke('session:releaseQueue', botName),
    setSessionModel: (botName, model, scope) => electron_1.ipcRenderer.invoke('session:setModel', botName, model, scope ?? null),
    setSessionEffort: (botName, effort, scope) => electron_1.ipcRenderer.invoke('session:setEffort', botName, effort, scope ?? null),
    getComposerCatalog: (botName, scope) => electron_1.ipcRenderer.invoke('session:composerCatalog', botName, scope ?? null),
    pickAttachments: (botName) => electron_1.ipcRenderer.invoke('session:pickAttachments', botName),
    getPathForFile: (file) => electron_1.webUtils.getPathForFile(file),
    stageAttachments: (botName, paths) => electron_1.ipcRenderer.invoke('session:stageAttachments', botName, paths),
    stageAttachmentData: (botName, name, data) => electron_1.ipcRenderer.invoke('session:stageAttachmentData', botName, name, data),
    stagePastedText: (botName, text) => electron_1.ipcRenderer.invoke('session:stagePastedText', botName, text),
    stageTempFile: (name, data) => electron_1.ipcRenderer.invoke('session:stageTempFile', name, data),
    clearConversation: (botName) => electron_1.ipcRenderer.invoke('session:clearConversation', botName),
    forkConversation: (botName) => electron_1.ipcRenderer.invoke('session:forkConversation', botName),
    compactConversation: (botName) => electron_1.ipcRenderer.invoke('session:compactConversation', botName),
    setPlanMode: (botName, on) => electron_1.ipcRenderer.invoke('session:setPlanMode', botName, on),
    respondApproval: (botName, requestId, decision, feedback) => electron_1.ipcRenderer.invoke('session:approval', botName, requestId, decision, feedback),
    respondQuestion: (botName, requestId, answers) => electron_1.ipcRenderer.invoke('session:question', botName, requestId, answers),
    dismissQuestion: (botName, requestId) => electron_1.ipcRenderer.invoke('session:dismissQuestion', botName, requestId),
    getPermissionRules: (botName) => electron_1.ipcRenderer.invoke('bots:permissionRules', botName),
    revokePermissionRule: (botName, index) => electron_1.ipcRenderer.invoke('bots:revokePermissionRule', botName, index),
    getBotMemory: (botName) => electron_1.ipcRenderer.invoke('bots:memory', botName),
    forgetBotMemoryFact: (botName, fact) => electron_1.ipcRenderer.invoke('bots:memoryForget', botName, fact),
    editBotMemoryFact: (botName, fact, newText) => electron_1.ipcRenderer.invoke('bots:memoryEdit', botName, fact, newText),
    undoBotMemoryHistoryRow: (botName, rowId) => electron_1.ipcRenderer.invoke('bots:memoryUndo', botName, rowId),
    getMemoryUpkeep: (botName) => electron_1.ipcRenderer.invoke('bots:memoryUpkeep', botName),
    setMemoryUpkeep: (botName, patch) => electron_1.ipcRenderer.invoke('bots:setMemoryUpkeep', botName, patch),
    tidyMemoryNow: (botName) => electron_1.ipcRenderer.invoke('bots:tidyNowMemory', botName),
    getAccountUsage: (provider, account, force) => electron_1.ipcRenderer.invoke('accounts:usage', provider, account, force),
    getModelCatalog: (agent, account) => electron_1.ipcRenderer.invoke('bots:modelCatalog', agent, account ?? null),
    setBotProjects: (botName, projects, defaultProject) => electron_1.ipcRenderer.invoke('bots:setProjects', botName, projects, defaultProject),
    setBotWorkers: (botName, workers) => electron_1.ipcRenderer.invoke('bots:setWorkers', botName, workers),
    dispatchWorker: (botName, workerName, projectPath, task) => electron_1.ipcRenderer.invoke('workers:dispatch', botName, workerName, projectPath, task),
    listDispatches: (botName) => electron_1.ipcRenderer.invoke('workers:list', botName),
    discardDispatch: (botName, dispatchId) => electron_1.ipcRenderer.invoke('workers:discard', botName, dispatchId),
    listWorkers: (botName) => electron_1.ipcRenderer.invoke('workers:listWorkers', botName),
    readWorker: (botName, workerId) => electron_1.ipcRenderer.invoke('workers:read', botName, workerId),
    sendWorkerMessage: (botName, workerId, text) => electron_1.ipcRenderer.invoke('workers:sendMessage', botName, workerId, text),
    stopWorker: (botName, workerId) => electron_1.ipcRenderer.invoke('workers:stop', botName, workerId),
    listWorkerPrompts: (botName) => electron_1.ipcRenderer.invoke('workers:pendingPrompts', botName),
    respondWorkerApproval: (botName, requestId, decision) => electron_1.ipcRenderer.invoke('workers:respondApproval', botName, requestId, decision),
    respondWorkerQuestion: (botName, requestId, answers) => electron_1.ipcRenderer.invoke('workers:respondQuestion', botName, requestId, answers),
    dismissWorkerQuestion: (botName, requestId) => electron_1.ipcRenderer.invoke('workers:dismissQuestion', botName, requestId),
    listItems: (botName) => electron_1.ipcRenderer.invoke('items:list', botName),
    showItem: (botName, uid) => electron_1.ipcRenderer.invoke('items:show', botName, uid),
    createItem: (botName, input) => electron_1.ipcRenderer.invoke('items:create', botName, input),
    commentItem: (botName, uid, text, attachments) => electron_1.ipcRenderer.invoke('items:comment', botName, uid, text, attachments),
    itemAttachmentDataUrl: (botName, path) => electron_1.ipcRenderer.invoke('items:attachmentDataUrl', botName, path),
    answerItem: (botName, uid, picks) => electron_1.ipcRenderer.invoke('items:answer', botName, uid, picks),
    markItemsSeen: (botName) => electron_1.ipcRenderer.invoke('items:markSeen', botName),
    setItem: (botName, uid, patch) => electron_1.ipcRenderer.invoke('items:set', botName, uid, patch),
    doneItem: (botName, uid, note) => electron_1.ipcRenderer.invoke('items:done', botName, uid, note),
    cancelItem: (botName, uid, reason) => electron_1.ipcRenderer.invoke('items:cancel', botName, uid, reason),
    linkItem: (botName, uid, ref) => electron_1.ipcRenderer.invoke('items:link', botName, uid, ref),
    snoozeItem: (botName, uid, until) => electron_1.ipcRenderer.invoke('items:snooze', botName, uid, until),
    unsnoozeItem: (botName, uid) => electron_1.ipcRenderer.invoke('items:unsnooze', botName, uid),
    reassignItem: (botName, uid, target, note) => electron_1.ipcRenderer.invoke('items:reassign', botName, uid, target, note),
    listProposals: () => electron_1.ipcRenderer.invoke('proposals:list'),
    createProposalBot: (proposalId) => electron_1.ipcRenderer.invoke('proposals:create', proposalId),
    dismissProposal: (proposalId) => electron_1.ipcRenderer.invoke('proposals:dismiss', proposalId),
    listBotImportSources: () => electron_1.ipcRenderer.invoke('bots:importSources'),
    requestImportUpdate: (botName) => electron_1.ipcRenderer.invoke('bots:requestImportUpdate', botName),
    listSchedules: (botName) => electron_1.ipcRenderer.invoke('schedules:list', botName),
    setSchedules: (botName, schedules) => electron_1.ipcRenderer.invoke('schedules:set', botName, schedules),
    listScheduleRuns: (botName) => electron_1.ipcRenderer.invoke('schedules:runs', botName),
    runScheduleNow: (botName, scheduleId) => electron_1.ipcRenderer.invoke('schedules:runNow', botName, scheduleId),
    precheckSchedule: (botName, input) => electron_1.ipcRenderer.invoke('schedules:precheck', botName, input),
    cancelScheduleRun: (botName, scheduleId) => electron_1.ipcRenderer.invoke('schedules:cancelRun', botName, scheduleId),
    getThreadHistory: (botName, threadId) => electron_1.ipcRenderer.invoke('bots:threadHistory', botName, threadId),
    listChats: (botName) => electron_1.ipcRenderer.invoke('chats:list', botName),
    createChat: (botName, title) => electron_1.ipcRenderer.invoke('chats:create', botName, title),
    renameChat: (botName, chatId, title) => electron_1.ipcRenderer.invoke('chats:rename', botName, chatId, title),
    deleteChat: (botName, chatId) => electron_1.ipcRenderer.invoke('chats:delete', botName, chatId),
    sendChatMessage: (botName, chatId, text, attachments) => electron_1.ipcRenderer.invoke('chats:send', botName, chatId, text, attachments),
    stopChatTurn: (botName, chatId) => electron_1.ipcRenderer.invoke('chats:stop', botName, chatId),
    listGroups: () => electron_1.ipcRenderer.invoke('groups:list'),
    createGroup: (input) => electron_1.ipcRenderer.invoke('groups:create', input),
    updateGroup: (groupId, patch) => electron_1.ipcRenderer.invoke('groups:update', groupId, patch),
    deleteGroup: (groupId) => electron_1.ipcRenderer.invoke('groups:delete', groupId),
    getGroupHistory: (groupId) => electron_1.ipcRenderer.invoke('groups:history', groupId),
    sendGroupMessage: (groupId, text, sourcePaths) => electron_1.ipcRenderer.invoke('groups:send', groupId, text, sourcePaths),
    getLinkPreview: (url) => electron_1.ipcRenderer.invoke('linkPreview:get', { url }),
    getUpdateStatus: () => electron_1.ipcRenderer.invoke('updates:getStatus'),
    checkForAppUpdate: () => electron_1.ipcRenderer.invoke('updates:check'),
    installAppUpdate: () => electron_1.ipcRenderer.invoke('updates:install'),
    onUpdateStatus: (callback) => {
        const listener = (_event, snapshot) => callback(snapshot);
        electron_1.ipcRenderer.on('updates:status', listener);
        return () => electron_1.ipcRenderer.removeListener('updates:status', listener);
    },
    onGroupEvent: (callback) => {
        const handler = (_event, payload) => callback(payload);
        electron_1.ipcRenderer.on('group:event', handler);
        return () => electron_1.ipcRenderer.removeListener('group:event', handler);
    },
    listHostMcpServers: () => electron_1.ipcRenderer.invoke('mcp:list'),
    addHostMcpServer: (server) => electron_1.ipcRenderer.invoke('mcp:add', server),
    updateHostMcpServer: (id, server) => electron_1.ipcRenderer.invoke('mcp:update', id, server),
    setHostMcpServerEnabled: (id, enabled) => electron_1.ipcRenderer.invoke('mcp:setEnabled', id, enabled),
    removeHostMcpServer: (id) => electron_1.ipcRenderer.invoke('mcp:remove', id),
    parseMcpPaste: (text) => electron_1.ipcRenderer.invoke('mcp:parsePaste', text),
    setBotTools: (botName, tools) => electron_1.ipcRenderer.invoke('bots:setTools', botName, tools),
    setBotHostMcpServers: (botName, enabled) => electron_1.ipcRenderer.invoke('bots:setHostMcpServers', botName, enabled),
    getSkillSurface: (botName) => electron_1.ipcRenderer.invoke('bots:skillSurface', botName),
    setSkillEnabled: (botName, skillName, enabled) => electron_1.ipcRenderer.invoke('bots:setSkillEnabled', botName, skillName, enabled),
    setBotDisabledSkills: (botName, disabled) => electron_1.ipcRenderer.invoke('bots:setDisabledSkills', botName, disabled),
    listGates: (botName) => electron_1.ipcRenderer.invoke('gates:list', botName),
    resolveGate: (botName, gateId, resolution) => electron_1.ipcRenderer.invoke('gates:resolve', botName, gateId, resolution),
    onGateEvent: (callback) => {
        const handler = (_event, payload) => callback(payload);
        electron_1.ipcRenderer.on('gate:event', handler);
        return () => electron_1.ipcRenderer.removeListener('gate:event', handler);
    },
    getOrchestrationSettings: () => electron_1.ipcRenderer.invoke('app:getOrchestrationSettings'),
    setOrchestrationSettings: (patch) => electron_1.ipcRenderer.invoke('app:setOrchestrationSettings', patch),
    onScheduleEvent: (callback) => {
        const handler = (_event, payload) => callback(payload);
        electron_1.ipcRenderer.on('schedule:event', handler);
        return () => electron_1.ipcRenderer.removeListener('schedule:event', handler);
    },
    onSessionEvent: (callback) => {
        const handler = (_event, payload) => callback(payload);
        electron_1.ipcRenderer.on('session:event', handler);
        return () => electron_1.ipcRenderer.removeListener('session:event', handler);
    },
    onWorkerEvent: (callback) => {
        const handler = (_event, payload) => callback(payload);
        electron_1.ipcRenderer.on('worker:event', handler);
        return () => electron_1.ipcRenderer.removeListener('worker:event', handler);
    },
    onLoginEvent: (callback) => {
        const handler = (_event, payload) => callback(payload);
        electron_1.ipcRenderer.on('login:event', handler);
        return () => electron_1.ipcRenderer.removeListener('login:event', handler);
    },
    onWorkerPrompt: (callback) => {
        const handler = (_event, payload) => callback(payload);
        electron_1.ipcRenderer.on('worker:prompt', handler);
        return () => electron_1.ipcRenderer.removeListener('worker:prompt', handler);
    },
    onWorkerPromptResolved: (callback) => {
        const handler = (_event, payload) => callback(payload);
        electron_1.ipcRenderer.on('worker:promptResolved', handler);
        return () => electron_1.ipcRenderer.removeListener('worker:promptResolved', handler);
    },
    onItemsEvent: (callback) => {
        const handler = (_event, payload) => callback(payload);
        electron_1.ipcRenderer.on('items:event', handler);
        return () => electron_1.ipcRenderer.removeListener('items:event', handler);
    },
    onProposalsEvent: (callback) => {
        const handler = () => callback();
        electron_1.ipcRenderer.on('proposals:event', handler);
        return () => electron_1.ipcRenderer.removeListener('proposals:event', handler);
    },
    onFocusBot: (callback) => {
        const handler = (_event, payload) => callback(payload);
        electron_1.ipcRenderer.on('app:focusBot', handler);
        return () => electron_1.ipcRenderer.removeListener('app:focusBot', handler);
    },
    onCloseRequested: (callback) => {
        const handler = () => callback();
        electron_1.ipcRenderer.on('app:closeRequested', handler);
        return () => electron_1.ipcRenderer.removeListener('app:closeRequested', handler);
    },
    onFullScreen: (callback) => {
        const handler = (_event, fullScreen) => callback(fullScreen);
        electron_1.ipcRenderer.on('app:fullScreen', handler);
        return () => electron_1.ipcRenderer.removeListener('app:fullScreen', handler);
    },
    confirmClose: () => electron_1.ipcRenderer.invoke('app:confirmClose'),
    // Window zoom (batch R keybindings): webFrame lives in the
    // preload, so the levels are kept here — step, and reset to 0.
    zoomIn: () => {
        zoomLevel = Math.min(3, zoomLevel + 0.5);
        electron_1.webFrame.setZoomLevel(zoomLevel);
        return Promise.resolve(zoomLevel);
    },
    zoomOut: () => {
        zoomLevel = Math.max(-3, zoomLevel - 0.5);
        electron_1.webFrame.setZoomLevel(zoomLevel);
        return Promise.resolve(zoomLevel);
    },
    zoomReset: () => {
        zoomLevel = 0;
        electron_1.webFrame.setZoomLevel(0);
        return Promise.resolve(0);
    }
};
if (process.contextIsolated) {
    electron_1.contextBridge.exposeInMainWorld('manta', api);
}
