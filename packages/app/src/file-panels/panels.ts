import { useMemo } from "react";
import type { PluginFilePanelProps } from "@getpaseo/plugin/client";
import { useInstalledPlugins } from "@/plugins/registry";
import { useHostFeature } from "@/runtime/host-features";
import { hostFilePanels, type FilePanel } from "./catalog";
export type { FilePanel, PluginFilePanel } from "./catalog";

/** Props shared by built-in file panels; excludes plugin-owned capabilities such as `openScreen`. */
export type BuiltinFilePanelProps = Omit<PluginFilePanelProps, "openScreen">;

export function useFilePanels(serverId: string): readonly FilePanel[] {
  const plugins = useInstalledPlugins();
  const documents = useHostFeature(serverId, "workspaceLibrary");
  return useMemo(
    () =>
      hostFilePanels(plugins.filter((plugin) => plugin.serverId === serverId)).filter(
        (panel) => documents || panel.id !== "builtin:document",
      ),
    [plugins, serverId, documents],
  );
}

/** Every host's panels; a plugin installed on several hosts contributes its panels once per host. */
export function useAllHostsFilePanels(): readonly FilePanel[] {
  const plugins = useInstalledPlugins();
  return useMemo(() => hostFilePanels(plugins), [plugins]);
}
