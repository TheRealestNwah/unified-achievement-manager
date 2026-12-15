import { randomBytes } from "crypto";
import fs from "fs";
import path from "path";
import { format } from "util";
import { app, BrowserWindow, dialog, ipcMain, Menu, session, shell } from "electron";
import { startDiscordPresence, stopDiscordPresence } from "./discordPresence";
import { automaticUpdatesEnabled, handleWindowClose, HIDDEN_LAUNCH_ARG, launchedHidden, markQuitting, showWindow, startTray, stopTray, unlockNotificationsEnabled } from "./tray";
import { startUnlockNotifications, stopUnlockNotifications } from "./notifications";
import { loadWindowState, trackWindowState } from "./windowState";
import { backupDataFolder, defaultBackupName, defaultExportName, exportToArchive, importFromArchive, type PortableData, restoreDataFolder } from "./backup";
import { LOCAL_TOKEN_HEADER } from "./localFetch";
import { checkForUpdatesNow, startAutoUpdates, stopAutoUpdates, updateStillInstalling } from "./updater";

interface RunningApp {
    url: string;
    dataDir: string;
    stop(): Promise<void>;
}

// Hosted runners may expose an unusable virtual GPU. Smoke mode must be able
// to render the dashboard and capture it without depending on GPU drivers.
if (process.env.UAM_SMOKE_TEST === "1") app.disableHardwareAcceleration();

const PROJECT_URL = "https://github.com/TheRealestNwah/unified-achievement-manager";

let mainWindow: BrowserWindow | null = null;
let running: RunningApp | null = null;
let shutdown: Promise<void> | null = null;
let appOrigin = "";

// Tests and the installer smoke check point the app at a scratch folder.
if (process.env.UAM_DATA_DIR) app.setPath("userData", path.resolve(process.env.UAM_DATA_DIR));
const dataDir = app.getPath("userData");
const logFile = path.join(dataDir, "logs", "main.log");

// A packaged app has no console, so everything the server logs goes to a file
// the user can find from the File menu.
function captureLogs(): void {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    try {
        if (fs.statSync(logFile).size > 5 * 1024 * 1024) fs.renameSync(logFile, `${logFile}.old`);
    } catch {
        // No log yet.
    }
    const stream = fs.createWriteStream(logFile, { flags: "a" });
    for (const level of ["log", "info", "warn", "error"] as const) {
        const original = console[level].bind(console);
        console[level] = (...args: unknown[]) => {
            stream.write(`${new Date().toISOString()} [${level}] ${format(...args)}\n`);
            original(...args);
        };
    }
}

function serverEntry(): string {
    return app.isPackaged
        ? path.join(process.resourcesPath, "server", "dist", "app.js")
        : path.join(__dirname, "..", "..", "server", "dist", "app.js");
}

function isAppUrl(url: string): boolean {
    try {
        return new URL(url).origin === appOrigin;
    } catch {
        return false;
    }
}

// Steam's OpenID sign-in has to happen inside the app window so the session
// it returns to is the app's own, and Steam gets linked to the profile (see #393)
// rather than ending up in the user's browser.
function isSteamSignIn(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === "https:" && parsed.hostname === "steamcommunity.com" && parsed.pathname.startsWith("/openid");
    } catch {
        return false;
    }
}

function openExternally(url: string): void {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
}

function guardNavigation(event: Electron.Event, url: string): void {
    if (isAppUrl(url) || isSteamSignIn(url)) return;
    event.preventDefault();
    openExternally(url);
}

const LOADING_PAGE = `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html>
<html><head><meta charset="utf-8"><title>Unified Achievement Manager</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; height: 100vh; display: grid; place-items: center; font-family: "Segoe UI", system-ui, sans-serif; background: Canvas; color: CanvasText; }
  p { opacity: .7; }
</style></head>
<body><div style="text-align:center"><h2>Unified Achievement Manager</h2><p>Starting up&hellip; the first launch takes a few seconds longer.</p></div></body></html>`)}`;

function createWindow(): BrowserWindow {
    const saved = loadWindowState(dataDir);
    const window = new BrowserWindow({
        ...saved.bounds,
        minWidth: 720,
        minHeight: 520,
        title: "Unified Achievement Manager",
        show: false,
        autoHideMenuBar: true,
        webPreferences: {
            preload: path.join(__dirname, "preload.js"),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
        },
    });
    // A login-time launch starts in the tray; startTray() shows the window if
    // the tray setting turns out to be off. (maximize() would also show it.)
    window.once("ready-to-show", () => {
        if (launchedHidden()) return;
        if (saved.maximized) window.maximize();
        window.show();
    });
    trackWindowState(window, dataDir);
    window.on("close", (event) => handleWindowClose(event, window));
    window.webContents.setWindowOpenHandler(({ url }) => {
        openExternally(url);
        return { action: "deny" };
    });
    window.webContents.on("will-navigate", guardNavigation);
    window.webContents.on("will-redirect", guardNavigation);
    void window.loadURL(LOADING_PAGE);
    return window;
}

// Settings → Desktop app → Check now (see #496). Only the dashboard itself
// may ask, not a page that ended up in the window some other way (Steam's
// sign-in page, say).
ipcMain.handle("uam:check-for-updates", (event) => {
    if (!isAppUrl(event.senderFrame?.url ?? "")) return;
    return checkForUpdatesNow();
});

// A native folder picker for the dashboard (see #522), so a folder path
// doesn't have to be typed in.
ipcMain.handle("uam:pick-folder", async (event, title: unknown) => {
    if (!isAppUrl(event.senderFrame?.url ?? "")) return null;
    const window = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = { title: typeof title === "string" ? title.slice(0, 100) : "Choose a folder", properties: ["openDirectory"] };
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
});

function buildMenu(): void {
    Menu.setApplicationMenu(
        Menu.buildFromTemplate([
            ...(process.platform === "darwin" ? [{ role: "appMenu" as const }] : []),
            {
                label: "File",
                submenu: [
                    { label: "Open Data Folder", click: () => void shell.openPath(dataDir) },
                    { label: "Open Log File", click: () => void shell.openPath(logFile) },
                    { type: "separator" },
                    { label: "Back Up…", click: () => void backUp() },
                    { label: "Restore from Backup…", click: () => void restoreFromBackup() },
                    { label: "Export for Another Computer…", click: () => void exportData() },
                    { label: "Import from Another Computer…", click: () => void importData() },
                    { type: "separator" },
                    { role: process.platform === "darwin" ? "close" : "quit" },
                ],
            },
            { role: "editMenu" },
            {
                label: "View",
                submenu: [
                    { role: "reload" },
                    { role: "toggleDevTools" },
                    { type: "separator" },
                    { role: "resetZoom" },
                    { role: "zoomIn" },
                    { role: "zoomOut" },
                    { type: "separator" },
                    { role: "togglefullscreen" },
                ],
            },
            ...(process.platform === "darwin" ? [{ role: "windowMenu" as const }] : []),
            {
                label: "Help",
                submenu: [
                    {
                        // Shows the dashboard's own list (see #288).
                        label: "Keyboard Shortcuts",
                        click: () => void mainWindow?.webContents.executeJavaScript("window.uamShowShortcuts?.()").catch(() => undefined),
                    },
                    { label: "Check for Updates…", click: () => void checkForUpdatesNow() },
                    { label: "Project Page", click: () => void shell.openExternal(PROJECT_URL) },
                    {
                        label: "About Unified Achievement Manager",
                        click: () =>
                            void dialog.showMessageBox({
                                title: "About Unified Achievement Manager",
                                message: `Unified Achievement Manager ${app.getVersion()}`,
                                detail: `Your data is stored in:\n${dataDir}`,
                            }),
                    },
                ],
            },
        ])
    );
}

const BUSY_PAGE = (message: string) =>
    `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html>
<html><head><meta charset="utf-8"><title>Unified Achievement Manager</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; height: 100vh; display: grid; place-items: center; font-family: "Segoe UI", system-ui, sans-serif; background: Canvas; color: CanvasText; }
  p { opacity: .7; }
</style></head>
<body><div style="text-align:center"><h2>Unified Achievement Manager</h2><p>${message}</p></div></body></html>`)}`;

let maintenanceRunning = false;

// Backups and restores need the database stopped (see #295), so both shut the
// server down, do their work, and relaunch the app - simpler and safer than
// restarting the in-process server and everything wired to it.
async function withServerStopped(message: string, task: () => Promise<void>): Promise<void> {
    if (maintenanceRunning) return;
    maintenanceRunning = true;
    stopTray();
    stopUnlockNotifications();
    await mainWindow?.loadURL(BUSY_PAGE(message)).catch(() => undefined);
    await stopServer();
    try {
        await task();
    } catch (err) {
        console.error(`${message} failed:`, err);
        await dialog.showMessageBox({
            type: "error",
            title: "Unified Achievement Manager",
            message: err instanceof Error ? err.message : String(err),
            detail: `Nothing was changed. Details are in the log file:\n${logFile}`,
        });
    }
    app.relaunch({ args: process.argv.slice(1).filter((arg) => arg !== HIDDEN_LAUNCH_ARG) });
    app.exit(0);
}

let databaseLostShown = false;

// The bundled PostgreSQL stopped under the running app - ended in Task
// Manager, or crashed (see #415). Nothing works without it, so rather than
// leave the dashboard failing request after request, say so and offer the
// restart that brings it back.
async function handleDatabaseLost(): Promise<void> {
    if (databaseLostShown || maintenanceRunning) return;
    databaseLostShown = true;
    stopTray();
    stopUnlockNotifications();
    // Also stops the dashboard polling the dead server.
    await mainWindow?.loadURL(BUSY_PAGE("The database stopped unexpectedly.")).catch(() => undefined);
    showWindow(mainWindow);
    const options: Electron.MessageBoxOptions = {
        type: "error",
        title: "Unified Achievement Manager",
        message: "The app's database stopped unexpectedly.",
        detail: `This can happen if its PostgreSQL process was ended or crashed. Restarting the app starts it again; your data is safe.

Details are in the log file:
${logFile}`,
        buttons: ["Restart", "Quit"],
        defaultId: 0,
        cancelId: 1,
    };
    const { response } = mainWindow ? await dialog.showMessageBox(mainWindow, options) : await dialog.showMessageBox(options);
    markQuitting();
    stopAutoUpdates();
    await stopServer();
    if (response === 0) app.relaunch({ args: process.argv.slice(1).filter((arg) => arg !== HIDDEN_LAUNCH_ARG) });
    app.exit(0);
}

async function backUp(): Promise<void> {
    const options: Electron.SaveDialogOptions = {
        title: "Back Up Unified Achievement Manager",
        defaultPath: path.join(app.getPath("documents"), defaultBackupName()),
        filters: [{ name: "Backup", extensions: ["gz"] }],
    };
    const { canceled, filePath } = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options);
    if (canceled || !filePath) return;
    await withServerStopped("Backing up&hellip; the app will restart when it's done.", async () => {
        await backupDataFolder(dataDir, filePath);
        console.log(`Backed up to ${filePath}`);
        await dialog.showMessageBox({
            title: "Backup complete",
            message: "Your library, logins, and settings are backed up.",
            detail: `${filePath}\n\nThe backup includes your platform logins - keep it somewhere private.`,
        });
    });
}

async function restoreFromBackup(): Promise<void> {
    const options: Electron.OpenDialogOptions = {
        title: "Restore from Backup",
        defaultPath: app.getPath("documents"),
        filters: [{ name: "Backup", extensions: ["gz"] }],
        properties: ["openFile"],
    };
    const { canceled, filePaths } = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);
    if (canceled || filePaths.length === 0) return;
    const { response } = await dialog.showMessageBox({
        type: "warning",
        title: "Restore from Backup",
        message: "Replace everything in the app with this backup?",
        detail: `${filePaths[0]}\n\nYour current library, logins, and settings are moved aside into the data folder (not deleted), and the app restarts.`,
        buttons: ["Restore", "Cancel"],
        defaultId: 1,
        cancelId: 1,
    });
    if (response !== 0) return;
    await withServerStopped("Restoring&hellip; the app will restart when it's done.", async () => {
        const previous = await restoreDataFolder(dataDir, filePaths[0]);
        console.log(`Restored ${filePaths[0]}; previous data kept in ${previous}`);
        await dialog.showMessageBox({
            title: "Restore complete",
            message: "The backup has been restored.",
            detail: `Your previous data was kept in:\n${previous}\n\nDelete that folder once you're happy with the restore.`,
        });
    });
}
// The server bundle is already loaded by start(); this just reaches its
// export/import functions (see #528).
function portableData(): PortableData {
    return require(serverEntry()) as PortableData;
}

async function exportData(): Promise<void> {
    const options: Electron.SaveDialogOptions = {
        title: "Export for Another Computer",
        defaultPath: path.join(app.getPath("documents"), defaultExportName()),
        filters: [{ name: "Export", extensions: ["gz"] }],
    };
    const { canceled, filePath } = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options);
    if (canceled || !filePath) return;
    await withServerStopped("Exporting&hellip; the app will restart when it's done.", async () => {
        await exportToArchive(portableData(), dataDir, filePath, app.getVersion());
        console.log(`Exported to ${filePath}`);
        await dialog.showMessageBox({
            title: "Export complete",
            message: "Your library, logins, and settings are exported.",
            detail: `${filePath}

Use File → Import from Another Computer… to load it on another computer, Windows or Mac. The export includes your platform logins - keep it somewhere private.`,
        });
    });
}

async function importData(): Promise<void> {
    const options: Electron.OpenDialogOptions = {
        title: "Import from Another Computer",
        defaultPath: app.getPath("documents"),
        filters: [{ name: "Export", extensions: ["gz"] }],
        properties: ["openFile"],
    };
    const { canceled, filePaths } = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);
    if (canceled || filePaths.length === 0) return;
    const { response } = await dialog.showMessageBox({
        type: "warning",
        title: "Import from Another Computer",
        message: "Replace everything in the app with this export?",
        detail: `${filePaths[0]}

Your current library, logins, and settings are moved aside into the data folder (not deleted), and the app restarts.

If you keep using the computer the export came from, let only one of them sync PSN and GOG: each sync renews the login and can sign the other copy out.`,
        buttons: ["Import", "Cancel"],
        defaultId: 1,
        cancelId: 1,
    });
    if (response !== 0) return;
    await withServerStopped("Importing&hellip; the app will restart when it's done.", async () => {
        const previous = await importFromArchive(portableData(), dataDir, filePaths[0]);
        console.log(`Imported ${filePaths[0]}; previous data kept in ${previous}`);
        await dialog.showMessageBox({
            title: "Import complete",
            message: "The export has been imported.",
            detail: `Your previous data was kept in:
${previous}

Delete that folder once you're happy with the import. Folder settings such as RPCS3's may need choosing again on this computer.`,
        });
    });
}

async function start(): Promise<void> {
    captureLogs();
    console.log(`Starting Unified Achievement Manager ${app.getVersion()} (data: ${dataDir})`);
    if (await updateStillInstalling()) {
        console.log("An update is still installing; not starting.");
        await dialog.showMessageBox({
            title: "Update in progress",
            message: "Unified Achievement Manager is still installing an update.",
            detail: "It reopens by itself when the update is done. This can take a few minutes.",
        });
        app.exit(0);
        return;
    }
    buildMenu();
    // Windows attributes notifications (see #250) to this ID; it matches
    // electron-builder's appId so they show under the app's own name.
    if (process.platform === "win32") app.setAppUserModelId("io.github.therealestnwah.unifiedachievementmanager");

    // Nothing the dashboard does needs camera, notifications, geolocation, etc.
    session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));

    mainWindow = createWindow();
    mainWindow.on("closed", () => (mainWindow = null));

    // Tells the in-process server it's inside the desktop app, so the
    // dashboard offers the desktop-only settings (see #249).
    process.env.UAM_DESKTOP = "1";
    // Only this window and this process may talk to the server (see requireLocalToken).
    const localToken = randomBytes(24).toString("hex");
    process.env.UAM_LOCAL_TOKEN = localToken;
    const { startApp } = require(serverEntry()) as {
        startApp(options: { dataDir: string; onDatabaseLost(): void }): Promise<RunningApp>;
    };
    running = await startApp({ dataDir, onDatabaseLost: () => void handleDatabaseLost() });
    appOrigin = new URL(running.url).origin;
    session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [`${appOrigin}/*`] }, (details, callback) => {
        callback({ requestHeaders: { ...details.requestHeaders, [LOCAL_TOKEN_HEADER]: localToken } });
    });
    console.log(`Server ready at ${running.url}`);
    await mainWindow?.loadURL(running.url);

    // Skipped during the smoke test (see #195) - it boots and quits in
    // seconds, not worth spinning up an IPC connection attempt for.
    if (process.env.UAM_SMOKE_TEST !== "1") startDiscordPresence(running.url);
    if (process.env.UAM_SMOKE_TEST !== "1") {
        await startTray(running.url, () => mainWindow);
        startUnlockNotifications(running.url, () => mainWindow, unlockNotificationsEnabled);
        startAutoUpdates({ getWindow: () => mainWindow, automaticUpdatesEnabled, beforeInstall: prepareForUpdate });
    }

    // CI launches the packaged app with this set to prove it boots end to end.
    if (process.env.UAM_SMOKE_TEST === "1") {
        const ready = await fetch(`${running.url}/readyz`);
        const title = await mainWindow?.webContents.executeJavaScript("document.title");
        if (!ready.ok || !title) throw new Error(`Smoke test failed: readyz ${ready.status}, title ${JSON.stringify(title)}`);
        if (process.platform === "darwin" && mainWindow) {
            mainWindow.close();
            if (mainWindow.isDestroyed() || mainWindow.isVisible()) throw new Error("Mac close did not hide the window");
            app.emit("activate");
            if (!mainWindow.isVisible()) throw new Error("Dock activation did not restore the window");
            const platform = await mainWindow.webContents.executeJavaScript("window.uamDesktop.platform");
            if (platform !== "darwin") throw new Error("Mac preload bridge is missing");
            console.log("Mac window lifecycle passed: close, Dock activate, preload");
        }
        if (process.env.UAM_SMOKE_SCREENSHOT && mainWindow) {
            const screenshot = await mainWindow.webContents.capturePage();
            fs.writeFileSync(process.env.UAM_SMOKE_SCREENSHOT, screenshot.toPNG());
        }
        console.log(`Smoke test passed: readyz ${ready.status}, dashboard "${title}"`);
        app.quit();
    }
}

// Shut everything down ahead of the update installer, which replaces the
// bundled PostgreSQL binaries (see #314).
async function prepareForUpdate(): Promise<void> {
    markQuitting();
    stopAutoUpdates();
    stopTray();
    stopUnlockNotifications();
    await stopServer();
}

function stopServer(): Promise<void> {
    shutdown ??= Promise.all([stopDiscordPresence(), running ? running.stop() : Promise.resolve()])
        .then(() => undefined)
        .catch((err) => console.error("Shutdown failed:", err));
    return shutdown;
}

if (!app.requestSingleInstanceLock()) {
    // Another copy is already running against the same data folder and
    // database; hand focus to it instead of starting a second server.
    app.quit();
} else {
    // Also brings the window back from the tray.
    app.on("second-instance", () => showWindow(mainWindow));

    app.on("activate", () => showWindow(mainWindow));
    app.on("window-all-closed", () => {
        if (process.platform !== "darwin") app.quit();
    });

    let readyToQuit = false;
    app.on("before-quit", (event) => {
        markQuitting();
        if (readyToQuit) return;
        event.preventDefault();
        stopAutoUpdates();
        stopTray();
        stopUnlockNotifications();
        void stopServer().finally(() => {
            readyToQuit = true;
            app.quit();
        });
    });

    app.whenReady()
        .then(start)
        .catch(async (err: unknown) => {
            console.error("Startup failed:", err);
            if (process.env.UAM_SMOKE_TEST !== "1") {
                dialog.showErrorBox(
                    "Unified Achievement Manager couldn't start",
                    `${err instanceof Error ? err.message : String(err)}\n\nDetails are in the log file:\n${logFile}`
                );
            }
            await stopServer();
            app.exit(1);
        });
}
