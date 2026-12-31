import path from "node:path";
import { existsSync } from "node:fs";
import { app, BrowserWindow, Notification, ipcMain, nativeImage, screen } from "electron";
import { getDesktopSettingsStore } from "../settings/desktop-settings-electron.js";

interface NotificationInput {
  silent?: unknown;
  title?: unknown;
  body?: unknown;
  data?: unknown;
}

interface NotificationClickPayload {
  data?: Record<string, unknown>;
}

const activeNotifications = new Set<Notification>();

function toTrimmedString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function toRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function getNotificationIcon(): Electron.NativeImage | null {
  const candidates = [
    path.resolve(__dirname, "../assets/icon.png"),
    path.resolve(__dirname, "../assets/64x64.png"),
    path.resolve(__dirname, "../assets/128x128.png"),
  ];

  for (const iconPath of candidates) {
    if (!existsSync(iconPath)) {
      continue;
    }
    const icon = nativeImage.createFromPath(iconPath);
    if (!icon.isEmpty()) {
      return icon;
    }
  }

  return null;
}

function focusSenderWindow(sender: Electron.WebContents): BrowserWindow | null {
  const win = BrowserWindow.fromWebContents(sender) ?? BrowserWindow.getAllWindows()[0] ?? null;
  if (!win || win.isDestroyed()) {
    return null;
  }
  win.show();
  if (win.isMinimized()) {
    win.restore();
  }
  win.focus();
  return win;
}

/**
 * macOS requires a notification to have been shown at least once before
 * the app appears in System Preferences > Notifications. We fire a
 * silent no-op notification during startup to ensure registration.
 */
export function ensureNotificationCenterRegistration(): void {
  if (process.platform !== "darwin" || !Notification.isSupported()) {
    return;
  }

  const probe = new Notification({ title: app.name, silent: true });
  probe.on("show", () => probe.close());
  setTimeout(() => probe.close(), 2_000);
  probe.show();
}

export function registerNotificationHandlers(): void {
  ipcMain.handle("paseo:notification:float", (event, input?: FloatingAlertInput) =>
    showAlertCard(event.sender, input),
  );
  ipcMain.handle("paseo:notification:isSupported", () => {
    return Notification.isSupported();
  });

  ipcMain.handle("paseo:notification:send", async (event, rawInput?: NotificationInput) => {
    if (!Notification.isSupported()) {
      return false;
    }

    const title = toTrimmedString(rawInput?.title);
    if (!title) {
      return false;
    }

    const body = toTrimmedString(rawInput?.body) ?? undefined;
    const data = toRecord(rawInput?.data);
    const icon = getNotificationIcon();
    const settings = await getDesktopSettingsStore().get();
    const notification = new Notification({
      title,
      ...(body ? { body } : {}),
      ...(icon ? { icon } : {}),
      silent: rawInput?.silent === true || !settings.notifications.playSound,
    });

    activeNotifications.add(notification);

    notification.on("click", () => {
      const win = focusSenderWindow(event.sender);
      if (win && data && Object.keys(data).length > 0) {
        const payload: NotificationClickPayload = { data };
        win.webContents.send("paseo:event:notification-click", payload);
      }
      activeNotifications.delete(notification);
    });

    notification.on("close", () => {
      activeNotifications.delete(notification);
    });

    notification.show();
    return true;
  });
}

interface FloatingAlertInput extends NotificationInput {
  corner?: unknown;
  seconds?: unknown;
  limit?: unknown;
}
const alerts: BrowserWindow[] = [];
const cardWidth = 354;
const cardHeight = 106;

function escapeText(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
function showAlertCard(sender: Electron.WebContents, input?: FloatingAlertInput): boolean {
  const title = toTrimmedString(input?.title);
  if (!title || sender.isDestroyed()) return false;
  const body = toTrimmedString(input?.body) ?? "";
  const count = Math.min(6, Math.max(1, Number(input?.limit) || 4));
  const seconds = Math.min(30, Math.max(3, Number(input?.seconds) || 6));
  const data = toRecord(input?.data);
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const top = input?.corner === "top";
  const layout = () => {
    alerts.forEach((card, i) => {
      const offset = 14 + i * (cardHeight + 8);
      card.setPosition(
        area.x + area.width - cardWidth - 14,
        area.y + (top ? offset : area.height - cardHeight - offset),
      );
    });
  };
  const card = new BrowserWindow({
    show: false,
    frame: false,
    resizable: false,
    focusable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    width: cardWidth,
    height: cardHeight,
    backgroundColor: "#21252c",
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      javascript: false,
    },
  });
  while (alerts.length >= count) alerts.pop()?.destroy();
  alerts.unshift(card);
  layout();
  const timer = setTimeout(() => {
    if (!card.isDestroyed()) card.destroy();
  }, seconds * 1000);
  card.once("closed", () => {
    clearTimeout(timer);
    const index = alerts.indexOf(card);
    if (index >= 0) alerts.splice(index, 1);
    layout();
  });
  card.webContents.on("will-navigate", (event, url) => {
    event.preventDefault();
    if (url === "https://paseo.invalid/open" && !sender.isDestroyed()) {
      const win = focusSenderWindow(sender);
      if (win && data) win.webContents.send("paseo:event:notification-click", { data });
      if (win && !win.isFocused()) win.flashFrame(true);
    }
    card.destroy();
  });
  const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'">
  <style>*{box-sizing:border-box}body{margin:0;font:13px/18px system-ui;color:#d5dbe5}a{color:inherit;text-decoration:none;display:block}main{border-left:4px solid #89b4ff;padding:12px 33px 12px 16px;height:100vh}b,strong{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}b{color:#92baff;font-size:11px;letter-spacing:1px}strong{font-size:14px;color:white;margin:4px 0}span{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere}aside{position:absolute;right:0;top:0;padding:10px;font-size:18px}</style>
  <a href="https://paseo.invalid/open"><main><b>PASEO</b><strong>${escapeText(title)}</strong><span>${escapeText(body)}</span></main></a><a href="https://paseo.invalid/close"><aside>×</aside></a>`;
  card.once("ready-to-show", () => {
    if (!card.isDestroyed()) card.showInactive();
  });
  void card.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html)).catch(() => {
    if (!card.isDestroyed()) card.destroy();
  });
  return true;
}
