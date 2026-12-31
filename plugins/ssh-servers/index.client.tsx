import {
  useAgents,
  useTranslation,
  type PluginClientContext,
  type PluginSidebarItemProps,
} from "@getpaseo/plugin/client";
import { useCallback, useMemo, useState } from "react";
import {
  SettingsAction,
  SettingsCard,
  SettingsSection,
  SettingsSelect,
  SidebarFooterIcon,
} from "@getpaseo/plugin/client/ui";
import { messages } from "./client/messages.js";
import { Servers, Approvals } from "./client/servers.js";

function Launcher({ openScreen, currentScreen }: PluginSidebarItemProps) {
  const open = useCallback(() => openScreen({ screenId: "servers" }), [openScreen]);
  return (
    <SidebarFooterIcon
      icon="Server"
      active={currentScreen?.screenId === "servers"}
      onPress={open}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  const title = messages.message("title");
  client.addScreen({ id: "servers", title, Component: Servers });
  client.addSidebarFooterIcon({ id: "ssh", title, Component: Launcher });
  client.addSettingsScreen({
    id: "servers",
    title,
    icon: "Server",
    Component: function ServerSettings() {
      const { t } = useTranslation(messages);
      const [chat, setChat] = useState("");
      const agents = useAgents({
        where: (item) => !item.background && item.status !== "closed",
        orderBy: ["lastActivityAt", "desc"],
        groupBy: (item) => ({
          key: item.id,
          title: `${item.title || item.provider} · ${item.id.slice(0, 6)}`,
        }),
      });
      const options = useMemo(
        () => [
          { value: "", label: t("all") },
          ...agents.map(({ key, title: label }) => ({ value: key, label: label ?? key })),
        ],
        [agents, t],
      );
      const agentId = agents.some(({ key }) => key === chat) ? chat : "";
      const open = useCallback(
        () =>
          client.openScreen({
            screenId: "servers",
            ...(agentId ? { params: { agentId } } : {}),
          }),
        [agentId],
      );
      return (
        <SettingsSection title={t("title")}>
          <SettingsCard>
            {agents.length > 0 && (
              <SettingsSelect
                label={t("chat")}
                options={options}
                value={agentId}
                onValueChange={setChat}
              />
            )}
            <SettingsAction
              label={agentId ? t("visibility") : t("connections")}
              hint={agentId ? t("scope") : t("help")}
              actionLabel={t("manage")}
              onPress={open}
            />
          </SettingsCard>
        </SettingsSection>
      );
    },
  });
  client.addChatFooterItem({ id: "ssh-approval", Component: Approvals });
  return () => {};
}
