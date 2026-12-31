export const events = [
  "permission",
  "question",
  "plan",
  "error",
  "finished",
  "terminalInput",
  "terminalFinished",
] as const;
export type AlertEvent = (typeof events)[number];
export const sounds = ["off", "silent", "ping", "bell", "drop", "custom"] as const;
export type AlertSound = (typeof sounds)[number];
export type Display = "floating" | "system" | "app";
export type AlertMode = "both" | "visual" | "sound" | "mute";
export interface Rule {
  kind: "project" | "provider";
  value: string;
  sound: AlertSound;
}
export interface AlertOptions {
  enabled: boolean;
  mode: AlertMode;
  display: Display;
  corner: "top" | "bottom";
  seconds: number;
  limit: number;
  idle: number;
  volume: number;
  skipFocused: boolean;
  subagents: boolean;
  tones: Record<AlertEvent, AlertSound>;
  rules: Rule[];
}
export interface Attention {
  kind: AlertEvent;
  agentTitle?: string;
  provider?: string;
  cwd?: string;
  subagent?: boolean;
  hidden?: boolean;
}
export interface AlertPayload {
  title: string;
  body?: string;
  data?: Record<string, unknown>;
}
export const defaults: AlertOptions = {
  enabled: false,
  mode: "both",
  display: "floating",
  corner: "bottom",
  seconds: 6,
  limit: 4,
  idle: 0,
  volume: 50,
  skipFocused: true,
  subagents: true,
  tones: {
    permission: "bell",
    question: "ping",
    plan: "bell",
    error: "drop",
    finished: "ping",
    terminalInput: "bell",
    terminalFinished: "ping",
  },
  rules: [],
};

export function eventKind(reason: "finished" | "permission" | "error", kind?: string): AlertEvent {
  if (reason === "permission" && (kind === "question" || kind === "plan")) return kind;
  return reason;
}

function pathKey(path: string) {
  return path.replaceAll("\\", "/").replace(/\/+$/, "");
}

export function alertPlan(options: AlertOptions, event: Attention) {
  if (!options.enabled || options.mode === "mute" || (!options.subagents && event.subagent))
    return null;
  const path = pathKey(event.cwd ?? "");
  const project = options.rules
    .filter(
      (r) =>
        r.kind === "project" &&
        (path === pathKey(r.value) || path.startsWith(pathKey(r.value) + "/")),
    )
    .sort((a, b) => b.value.length - a.value.length)[0];
  const provider = options.rules.find((r) => r.kind === "provider" && r.value === event.provider);
  const tone = options.tones[event.kind];
  if (tone === "off") return null;
  const selected = project?.sound ?? provider?.sound ?? tone;
  if (selected === "off") return null;
  return {
    sound: options.mode === "visual" || selected === "silent" ? null : selected,
    visual: options.mode !== "sound",
  };
}
