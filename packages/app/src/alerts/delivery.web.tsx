import { useCallback, useEffect } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { create } from "zustand";
import { PressRow } from "@/components/ui/press-row";
import { getDesktopHost } from "@/desktop/host";
import { useDesktopSettings } from "@/desktop/settings/desktop-settings";
import { sendOsNotification } from "@/utils/os-notifications";
import { WEB_NOTIFICATION_CLICK_EVENT } from "@/notification-open";
import {
  alertPlan,
  type AlertEvent,
  type AlertPayload,
  type AlertSound,
  type Attention,
} from "./model";
import { useAlerts } from "./preferences.web";
import { i18n } from "@/i18n/i18next";
import { alertLabels } from "./labels";

type Card = AlertPayload & { id: number };
const useCards = create<{ cards: Card[] }>(() => ({ cards: [] }));
let serial = 0;
let allowSound = true;
let context: AudioContext | undefined;

function dismiss(id: number) {
  useCards.setState((state) => ({ cards: state.cards.filter((entry) => entry.id !== id) }));
}
function card(payload: AlertPayload) {
  const { seconds, limit } = useAlerts.getState();
  const id = ++serial;
  useCards.setState((state) => ({ cards: [{ ...payload, id }, ...state.cards].slice(0, limit) }));
  setTimeout(() => dismiss(id), seconds * 1000);
}
function AlertCard({ item }: { item: Card }) {
  const click = useCallback(() => {
    dismiss(item.id);
    if (item.data)
      window.dispatchEvent(
        new CustomEvent(WEB_NOTIFICATION_CLICK_EVENT, {
          detail: { data: item.data },
          cancelable: true,
        }),
      );
  }, [item]);
  return (
    <PressRow
      style={s.card}
      highlightStyle={s.highlight}
      onPress={click}
      accessibilityRole="button"
      accessibilityLabel={item.title}
    >
      <Text style={s.title} numberOfLines={1}>
        {item.title}
      </Text>
      {!!item.body && (
        <Text style={s.body} numberOfLines={3}>
          {item.body}
        </Text>
      )}
    </PressRow>
  );
}
function storageChanged(event: StorageEvent) {
  if (event.key === "paseo.alerts") void useAlerts.persist.rehydrate();
}
function wake() {
  if (typeof AudioContext === "undefined") return;
  context ??= new AudioContext();
  if (context.state === "suspended") void context.resume().catch(() => undefined);
}

export function AlertViewport() {
  const cards = useCards((state) => state.cards);
  const corner = useAlerts((state) => state.corner);
  const enabled = useAlerts((state) => state.enabled);
  const { settings } = useDesktopSettings();
  useEffect(() => {
    allowSound = settings.notifications.playSound;
  }, [settings.notifications.playSound]);
  useEffect(() => {
    window.addEventListener("storage", storageChanged);
    return () => window.removeEventListener("storage", storageChanged);
  }, []);
  useEffect(() => {
    if (!enabled) return;
    window.addEventListener("pointerdown", wake);
    window.addEventListener("keydown", wake);
    return () => {
      window.removeEventListener("pointerdown", wake);
      window.removeEventListener("keydown", wake);
    };
  }, [enabled]);
  if (!cards.length) return null;
  return (
    <View pointerEvents="box-none" style={[s.viewport, corner === "top" ? s.top : s.bottom]}>
      {cards.map((item) => (
        <AlertCard item={item} key={item.id} />
      ))}
    </View>
  );
}

export function includeFocusedChat() {
  const settings = useAlerts.getState();
  return settings.enabled && !settings.skipFocused;
}

async function play(tone: AlertSound, kind: AlertEvent, volume: number) {
  if (!volume || tone === "silent" || tone === "off") return;
  if (tone === "custom") {
    const data = localStorage.getItem("paseo.alerts.audio." + kind);
    if (data) {
      const audio = new Audio(data);
      audio.volume = volume / 100;
      try {
        await audio.play();
        return;
      } catch {
        /* A removed codec can make a saved sound unplayable. */
      }
    }
  }
  if (typeof AudioContext === "undefined") return;
  const ctx = (context ??= new AudioContext());
  if (ctx.state === "suspended") await ctx.resume();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const start = ctx.currentTime;
  const frequency = { bell: 690, drop: 440, ping: 930, custom: 930 }[tone];
  osc.frequency.setValueAtTime(frequency, start);
  if (tone === "drop") osc.frequency.exponentialRampToValueAtTime(240, start + 0.18);
  const duration = tone === "bell" ? 0.55 : 0.25;
  gain.gain.setValueAtTime(0.001, start);
  gain.gain.exponentialRampToValueAtTime(volume * 0.0018, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(start);
  osc.stop(start + duration);
}

async function visual(payload: AlertPayload, preview = false) {
  const settings = useAlerts.getState();
  if (preview || !document.hasFocus()) {
    if (
      settings.display === "system" &&
      (await sendOsNotification({ ...payload, silent: true }).catch(() => false))
    )
      return;
    const floating = getDesktopHost()?.notification?.float;
    if (
      settings.display === "floating" &&
      floating &&
      (await floating({
        ...payload,
        corner: settings.corner,
        seconds: settings.seconds,
        limit: settings.limit,
      }).catch(() => false))
    )
      return;
  }
  card(payload);
}
export function testAlert(kind: AlertEvent, title: string) {
  const settings = useAlerts.getState();
  void play(settings.tones[kind], kind, settings.volume).catch(() => undefined);
  void visual({ title, body: "Paseo" }, true);
}

// The daemon already selects one window per account from client presence.
export async function deliverAttention(payload: AlertPayload, event: Attention): Promise<boolean> {
  const settings = useAlerts.getState();
  if (!settings.enabled) return sendOsNotification(payload);
  const plan = alertPlan(settings, event);
  if (!plan) return false;
  if (plan.sound && allowSound)
    void play(plan.sound, event.kind, settings.volume).catch(() => undefined);
  if (plan.visual) {
    const title = [
      alertLabels(i18n.language)[event.kind],
      event.agentTitle ?? event.provider ?? payload.title,
    ].join(" · ");
    await visual(event.hidden ? { title: "Paseo", data: payload.data } : { ...payload, title });
  }
  return true;
}
const s = StyleSheet.create((theme) => ({
  viewport: {
    position: "absolute",
    right: theme.spacing[4],
    width: 340,
    maxWidth: "92%",
    gap: theme.spacing[2],
    zIndex: 10000,
  },
  top: { top: theme.spacing[4] },
  bottom: { bottom: theme.spacing[4] },
  card: {
    backgroundColor: theme.colors.surface1,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderLeftWidth: 3,
    borderLeftColor: theme.colors.accent,
    borderRadius: 12,
    padding: theme.spacing[4],
    gap: theme.spacing[1],
  },
  highlight: { backgroundColor: theme.colors.surface2 },
  title: { color: theme.colors.foreground, fontSize: theme.fontSize.base, fontWeight: "600" },
  body: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm, lineHeight: 18 },
}));
