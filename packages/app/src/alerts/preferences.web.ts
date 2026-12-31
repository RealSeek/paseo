import { create } from "zustand";
import { persist } from "zustand/middleware";
import { defaults, type AlertOptions } from "./model";

export const useAlerts = create<
  AlertOptions & { update: (patch: Partial<AlertOptions>) => void }
>()(
  persist(
    (set) => ({
      ...defaults,
      update: (patch) => set(patch),
    }),
    { name: "paseo.alerts" },
  ),
);

export function alertPresence() {
  const settings = useAlerts.getState();
  return settings.enabled
    ? { alertIdleMinutes: settings.idle, notifyFocusedAgent: !settings.skipFocused }
    : {};
}
