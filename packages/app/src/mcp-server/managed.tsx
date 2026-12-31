import { Switch } from "@/components/ui/switch";
import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type { ManagedMcpService, ManagedMcpSnapshot } from "@getpaseo/protocol/managed-mcp";
import {
  SettingsSection,
  SettingsCard,
  SettingsRow,
  SettingsInput,
  SettingsSwitch,
} from "@/components/settings";
import { Button } from "@/components/ui/button";
import { FormTextInput } from "@/components/ui/form-field";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { confirmDialog } from "@/utils/confirm-dialog";
import {
  parseServers,
  replaceServices,
  serviceFields,
  serviceJson,
  type ServiceFields,
} from "./managed-model";

const en = {
  unsupported: "Shared MCP servers are unavailable on this host.",
  description:
    "Enabled services are available to supported agents on this host. Changes apply on launch, resume or the next idle prompt.",
  name: "Server name",
  command: "Command on the host",
  args: "Arguments · JSON array",
  headers: "HTTP headers · JSON",
  environment: "Environment · JSON",
  alwaysLoad: "Always load tools when supported",
  form: "Form",
  one: "Use JSON for multi-server imports.",
  add: "Add server",
  edit: "Edit",
  save: "Save",
  cancel: "Cancel",
  remove: "Remove",
  reload: "Refresh",
  test: "Test connection",
  empty: "No shared servers",
  enabled: "Enabled",
  connected: "Connected · tools",
  hint: "Paste one configuration or a complete mcpServers object. Use HTTP, SSE or stdio. Arguments are a JSON array.",
  privacy:
    "Only add trusted services. Enabled agents can use them in every workspace. Credentials are stored in the host's private JSON file and visible to host administrators.",
  testHint: "Testing starts the command or connects from this host. Saving alone does neither.",
};
const zh: typeof en = {
  unsupported: "当前主机不支持共享 MCP 服务。",
  description: "在此主机配置一次，支持的客户端均可使用。新建、恢复或空闲会话下次发消息时生效。",
  name: "服务名称",
  command: "主机上的启动命令",
  args: "启动参数 · JSON 数组",
  headers: "请求头 · JSON",
  environment: "环境变量 · JSON",
  alwaysLoad: "在支持的客户端始终加载工具",
  form: "表单",
  one: "批量导入请使用 JSON 编辑器。",
  add: "添加服务",
  edit: "编辑",
  save: "保存",
  cancel: "取消",
  remove: "删除",
  reload: "刷新",
  test: "测试连接",
  empty: "尚未添加共享服务",
  enabled: "启用",
  connected: "连接成功 · 工具数量",
  hint: "粘贴单个服务配置或包含 mcpServers 的完整 JSON。支持 HTTP、SSE 和 stdio，启动参数请使用 JSON 数组。",
  privacy:
    "仅添加可信服务。所有工作区的智能体均可调用已启用的服务。凭据保存在主机私有 JSON 文件中，主机管理员可以查看。",
  testHint: "测试会在此主机启动命令或连接服务。单独保存不会启动或连接。",
};
function useCopy() {
  return useTranslation().i18n.language.startsWith("zh") ? zh : en;
}
const examples = {
  http: { type: "http", url: "https://example.com/mcp", headers: {} },
  stdio: { type: "stdio", command: "", args: [], env: {} },
  sse: { type: "sse", url: "https://example.com/sse", headers: {} },
} as const satisfies Record<string, ManagedMcpService["config"]>;
function Row({
  item,
  busy,
  edit,
  toggle,
}: {
  item: ManagedMcpService;
  busy: boolean;
  edit: (s: ManagedMcpService) => void;
  toggle: (s: ManagedMcpService) => void;
}) {
  const t = useCopy();
  const open = useCallback(() => edit(item), [edit, item]);
  const flip = useCallback(() => toggle(item), [toggle, item]);
  return (
    <SettingsRow label={item.name} hint={item.config.type.toUpperCase()}>
      <View style={s.row}>
        <Button size="sm" variant="outline" disabled={busy} onPress={open}>
          {t.edit}
        </Button>
        <Switch
          value={item.enabled}
          disabled={busy}
          onValueChange={flip}
          accessibilityLabel={item.name}
        />
      </View>
    </SettingsRow>
  );
}

type Save = (original: string | null, items: ManagedMcpService[]) => Promise<void>;
function Fields({
  value,
  change,
  busy,
}: {
  value: ServiceFields;
  change: (value: ServiceFields) => void;
  busy: boolean;
}) {
  const t = useCopy();
  const stdio = value.type === "stdio";
  const endpoint = useCallback(
    (next: string) => change({ ...value, endpoint: next }),
    [value, change],
  );
  const args = useCallback((next: string) => change({ ...value, args: next }), [value, change]);
  const variables = useCallback(
    (next: string) => change({ ...value, variables: next }),
    [value, change],
  );
  const always = useCallback(
    (alwaysLoad: boolean) => change({ ...value, alwaysLoad }),
    [value, change],
  );
  return (
    <>
      <SettingsInput
        label={stdio ? t.command : "URL"}
        initialValue={value.endpoint}
        onChangeText={endpoint}
        disabled={busy}
      />
      {stdio && (
        <SettingsInput
          label={t.args}
          initialValue={value.args}
          onChangeText={args}
          disabled={busy}
        />
      )}
      <SettingsInput
        label={stdio ? t.environment : t.headers}
        initialValue={value.variables}
        onChangeText={variables}
        disabled={busy}
      />
      <SettingsSwitch
        label={t.alwaysLoad}
        value={value.alwaysLoad}
        onValueChange={always}
        disabled={busy}
      />
    </>
  );
}
function Editor({
  serverId,
  service,
  onSave,
  cancel,
}: {
  serverId: string;
  service: ManagedMcpService | null;
  onSave: Save;
  cancel: () => void;
}) {
  const t = useCopy();
  const client = useHostRuntimeClient(serverId);
  const [name, rename] = useState(service?.name ?? "");
  const [enabled, setEnabled] = useState(service?.enabled ?? true);
  const [json, setJson] = useState(() => JSON.stringify(service?.config ?? examples.http, null, 2));
  const [fields, setFields] = useState<ServiceFields | null>(() =>
    service ? serviceFields(service.config) : null,
  );
  const [reset, setReset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const run = useCallback(
    async (op: "save" | "test" | "remove") => {
      if (!client || busy) return;
      setBusy(true);
      setError("");
      setNotice("");
      try {
        if (op === "remove") {
          if (
            service &&
            (await confirmDialog({
              title: t.remove + " MCP",
              message: service.name,
              destructive: true,
              confirmLabel: t.remove,
              cancelLabel: t.cancel,
            }))
          )
            await onSave(service.name, []);
          return;
        }
        const entries = parseServers(fields ? serviceJson(fields) : json, name, enabled);
        if (op === "save") {
          await onSave(service?.name ?? null, entries);
          return;
        }
        if (
          !(await confirmDialog({
            title: t.test,
            message: t.testHint + "\n" + entries.map((e) => e.name).join(", "),
            confirmLabel: t.test,
            cancelLabel: t.cancel,
          }))
        )
          return;
        const feedback: string[] = [];
        for (const entry of entries) {
          const { tools } = await client.managedMcp({ op: "test", config: entry.config });
          feedback.push(
            entry.name +
              " · " +
              t.connected +
              " " +
              (tools?.length ?? 0) +
              "\n" +
              (tools ?? []).slice(0, 20).join(", "),
          );
        }
        setNotice(feedback.join("\n"));
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [client, busy, t, fields, json, name, enabled, onSave, service],
  );
  const save = useCallback(() => void run("save"), [run]);
  const test = useCallback(() => void run("test"), [run]);
  const remove = useCallback(() => void run("remove"), [run]);
  const templates = Object.values(examples).map((example) => ({
    label: example.type,
    select: () => {
      setFields(serviceFields(example));
      setReset((n) => n + 1);
      setNotice("");
    },
  }));
  const toggleEditor = useCallback(() => {
    setError("");
    setNotice("");
    try {
      if (fields) {
        setJson(serviceJson(fields));
        setFields(null);
      } else {
        const entries = parseServers(json, name || "preview", enabled);
        if (entries.length !== 1 || Object.hasOwn(JSON.parse(json), "mcpServers"))
          throw new Error(t.one);
        setFields(serviceFields(entries[0].config));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [fields, json, name, enabled, t]);
  const changeFields = useCallback((value: ServiceFields) => {
    setFields(value);
    setNotice("");
  }, []);
  const change = useCallback((text: string) => {
    setJson(text);
    setNotice("");
  }, []);
  return (
    <SettingsCard>
      <SettingsInput label={t.name} initialValue={name} onChangeText={rename} disabled={busy} />
      <SettingsSwitch
        label={t.enabled}
        value={enabled}
        onValueChange={setEnabled}
        disabled={busy}
      />
      <View style={s.editor}>
        <Text style={s.hint}>{t.hint}</Text>
        {!service && (
          <View style={s.row}>
            {templates.map((template) => (
              <Button key={template.label} disabled={busy} onPress={template.select} size="sm">
                {template.label.toUpperCase()}
              </Button>
            ))}
          </View>
        )}
        <View style={s.row}>
          <Button size="sm" variant="outline" onPress={toggleEditor} disabled={busy}>
            {fields ? "JSON" : t.form}
          </Button>
          {fields && <Text style={s.hint}>{fields.type.toUpperCase()}</Text>}
        </View>
        {fields ? (
          <Fields key={reset} value={fields} change={changeFields} busy={busy} />
        ) : (
          <FormTextInput
            multiline
            monospace
            initialValue={json}
            resetKey={reset}
            onChangeText={change}
            editable={!busy}
            autoCorrect={false}
            autoCapitalize="none"
            style={s.json}
            accessibilityLabel="MCP JSON"
          />
        )}
        <Text style={s.hint}>{t.privacy}</Text>
        {!!error && (
          <Text style={s.error} selectable>
            {error}
          </Text>
        )}
        {!!notice && (
          <Text style={s.hint} selectable>
            {notice}
          </Text>
        )}
        <View style={s.row}>
          <Button size="sm" variant="default" disabled={!client || busy} onPress={save}>
            {t.save}
          </Button>
          <Button size="sm" disabled={!client || busy} onPress={test}>
            {t.test}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onPress={cancel}>
            {t.cancel}
          </Button>
          {service && (
            <Button size="sm" variant="destructive" disabled={!client || busy} onPress={remove}>
              {t.remove}
            </Button>
          )}
        </View>
      </View>
    </SettingsCard>
  );
}

export function ManagedMcpSettings({ serverId }: { serverId: string }) {
  const { t: translate } = useTranslation();
  const supported = useHostFeature(serverId, "managedMcp");
  const client = useHostRuntimeClient(serverId);
  const t = useCopy();
  const [state, setState] = useState<ManagedMcpSnapshot>();
  const [editing, edit] = useState<ManagedMcpService | null>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    if (!client || !supported) return;
    setBusy(true);
    setError("");
    try {
      setState((await client.managedMcp({ op: "read" })).snapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [client, supported]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const save = useCallback<Save>(
    async (original, items) => {
      if (!client || !state) return;
      const services = replaceServices(state.services, original, items);
      setBusy(true);
      try {
        const next = await client.managedMcp({ op: "save", revision: state.revision, services });
        setState(next.snapshot);
        setError("");
        edit(undefined);
      } finally {
        setBusy(false);
      }
    },
    [client, state],
  );
  const toggle = useCallback(
    (item: ManagedMcpService) => {
      void save(item.name, [{ ...item, enabled: !item.enabled }]).catch((err) =>
        setError(String(err)),
      );
    },
    [save],
  );
  const close = useCallback(() => edit(undefined), []);
  const add = useCallback(() => edit(null), []);
  if (!state && (!client || !supported)) {
    return (
      <SettingsCard>
        <SettingsRow hint={!client ? translate("mcpServer.unavailable") : t.unsupported} />
      </SettingsCard>
    );
  }
  return (
    <SettingsSection title={translate("settings.hostSections.sharedMcp")}>
      {!client && <Text style={s.hint}>{translate("mcpServer.unavailable")}</Text>}
      {editing !== undefined ? (
        <Editor serverId={serverId} service={editing} onSave={save} cancel={close} />
      ) : (
        <SettingsCard>
          <SettingsRow
            label={t.description}
            error={error || null}
            hint={state?.services.length === 0 ? t.empty : undefined}
          >
            <View style={s.row}>
              <Button size="sm" variant="ghost" disabled={!client} loading={busy} onPress={refresh}>
                {t.reload}
              </Button>
              <Button size="sm" disabled={!client || !state || busy} onPress={add}>
                {t.add}
              </Button>
            </View>
          </SettingsRow>
          {state?.services.map((item) => (
            <Row key={item.name} item={item} busy={!client || busy} edit={edit} toggle={toggle} />
          ))}
        </SettingsCard>
      )}
    </SettingsSection>
  );
}
const s = StyleSheet.create((theme) => ({
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: theme.spacing[2] },
  editor: { padding: theme.spacing[3], gap: theme.spacing[3] },
  hint: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm, lineHeight: 19 },
  error: { color: theme.colors.destructive, fontSize: theme.fontSize.sm },
  json: { minHeight: 168, maxHeight: 350 },
}));
