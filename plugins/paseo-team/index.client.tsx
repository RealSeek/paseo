import { useCallback, useMemo, useState } from "react";
import {
  defineTranslations,
  useAgent,
  useAgents,
  usePaseo,
  useSettings,
  useTranslation,
  type PluginClientContext,
} from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
} from "@getpaseo/plugin/client/ui";
import { collaboration, modeKey, modes, modeSchema, type Mode } from "./shared/settings.js";

const messages = defineTranslations({
  resources: {
    en: {
      title: "Multi-model collaboration",
      mode: "Default mode",
      auto: "Automatic",
      team: "Team",
      review: "Independent review",
      manual: "Manual",
      autoHint: "Delegate independent parts when it helps. Keep small tasks local.",
      teamHint: "Split substantial work across complementary models.",
      reviewHint: "Ask up to two reviewers for read-only assessments. The coordinator owns edits.",
      manualHint: "Leave delegation to your own instructions.",
      scope: "Applies when sessions open or reload on this host. Delegation uses model quota.",
      roles: "Describe model strengths in Agent Profiles.",
      chat: "Chat override",
      select: "Choose a chat",
      override: "Chat mode",
      inherit: "Use host default",
      idle: "Wait until this chat is idle to change its mode.",
      reload: "Changing the mode reloads only this chat.",
      loading: "Loading…",
      retry: "Reload",
      reset: "Reset",
    },
    "zh-CN": {
      title: "多模型协作",
      mode: "默认模式",
      auto: "智能协作",
      team: "团队协作",
      review: "独立会审",
      manual: "手动",
      autoHint: "有助于解决问题时主动分工，简单任务由当前模型完成。",
      teamHint: "较大的任务优先拆分给擅长不同工作的模型。",
      reviewHint: "邀请最多两位成员独立提供只读意见，由主智能体负责修改。",
      manualHint: "不追加协作规则，按你自己的指令分工。",
      scope: "本主机的会话在新建或重新加载时生效。委派任务会消耗相应模型的额度。",
      roles: "在智能体配置中备注各个模型擅长的工作。",
      chat: "单独设置对话",
      select: "选择对话",
      override: "对话模式",
      inherit: "跟随主机默认模式",
      idle: "对话空闲后可切换模式。",
      reload: "切换模式只会重新加载所选对话。",
      loading: "正在加载…",
      retry: "重新加载",
      reset: "恢复默认",
    },
  },
});

function ChatMode({ id }: { id: string }) {
  const { t } = useTranslation(messages);
  const paseo = usePaseo();
  const agent = useAgent(id, (item) => ({ status: item.status, mode: item.metadata[modeKey] }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idle = agent?.status === "idle";
  const options = useMemo(
    () => [
      { value: "default" as const, label: t("inherit") },
      ...modes.map((value) => ({ label: t(value), value })),
    ],
    [t],
  );
  const change = useCallback(
    async (value: Mode | "default") => {
      if (!idle || saving) return;
      setSaving(true);
      setError(null);
      try {
        const session = paseo.agents.ref(id);
        await session.setMetadata({ [modeKey]: value === "default" ? null : value });
        await session.reload();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setSaving(false);
      }
    },
    [id, idle, paseo, saving],
  );
  if (!agent) return null;
  return (
    <SettingsSelect
      label={t("override")}
      value={modeSchema.safeParse(agent.mode).data ?? "default"}
      hint={idle ? t("reload") : t("idle")}
      options={options}
      disabled={!idle || saving}
      onValueChange={change}
      error={error}
    />
  );
}

function TeamSettings() {
  const { t } = useTranslation(messages);
  const settings = useSettings(collaboration);
  const [chat, setChat] = useState("");
  const agents = useAgents({
    where: (item) => !item.background && !item.parentAgentId && item.status !== "closed",
    orderBy: ["lastActivityAt", "desc"],
    groupBy: (item) => ({
      key: item.id,
      title: `${item.title || item.provider} · ${item.id.slice(0, 6)}`,
    }),
  });
  const chats = useMemo(
    () => [
      { value: "", label: t("select") },
      ...agents.map(({ key, title }) => ({ value: key, label: title ?? key })),
    ],
    [agents, t],
  );
  const selected = agents.some(({ key }) => key === chat) ? chat : "";
  const options = useMemo(() => modes.map((value) => ({ label: t(value), value })), [t]);
  const change = useCallback(
    (mode: Mode) => {
      if (settings.status === "ready") void settings.save({ mode }, settings.revision);
    },
    [settings],
  );
  return (
    <SettingsSection title={t("title")}>
      <SettingsCard>
        {settings.status === "loading" && <SettingsRow label={t("loading")} />}
        {settings.status === "ready" && (
          <>
            <SettingsSelect
              label={t("mode")}
              hint={t(`${settings.values.mode}Hint`)}
              options={options}
              value={settings.values.mode}
              onValueChange={change}
              disabled={settings.saving}
              error={settings.saveError}
            />
            <SettingsRow label={t("scope")} hint={t("roles")} />
            {agents.length > 0 && (
              <SettingsSelect
                label={t("chat")}
                options={chats}
                value={selected}
                onValueChange={setChat}
              />
            )}
            {selected ? <ChatMode key={selected} id={selected} /> : null}
          </>
        )}
        {(settings.status === "invalid" || settings.status === "error") && (
          <SettingsAction
            label={settings.error}
            actionLabel={settings.status === "invalid" ? t("reset") : t("retry")}
            onPress={settings.status === "invalid" ? settings.reset : settings.reload}
          />
        )}
      </SettingsCard>
    </SettingsSection>
  );
}

export default function contribute(client: PluginClientContext) {
  return client.addSettingsScreen({
    id: "team",
    title: messages.message("title"),
    icon: "Users",
    Component: TeamSettings,
  });
}
