import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { PluginTheme, RpcInput } from "@getpaseo/plugin";
import {
  useRpc,
  useSubscription,
  useTranslation,
  type PluginChatFooterItemProps,
  type PluginScreenProps,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView, SettingsSwitch, TextInput } from "@getpaseo/plugin/client/ui";
import {
  answer,
  connect,
  destination,
  manage,
  profile,
  watch,
  type Approval,
  type ConnectionResult,
  type Profile,
  type Snapshot,
} from "../shared/contracts.js";
import { messages } from "./messages.js";

type Colors = PluginTheme["colors"];
function styles(c: Colors) {
  return StyleSheet.create({
    page: { flex: 1, backgroundColor: c.surface0 },
    body: { width: "100%", maxWidth: 780, alignSelf: "center", padding: 18, gap: 14 },
    row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
    card: {
      backgroundColor: c.surface1,
      borderColor: c.border,
      borderWidth: 1,
      borderRadius: 12,
      padding: 16,
      gap: 12,
    },
    prompt: { marginVertical: 6, borderColor: c.statusWarning },
    heading: { fontSize: 19, color: c.foreground, fontWeight: "600", flex: 1 },
    title: { fontSize: 16, color: c.foreground, fontWeight: "600", flexShrink: 1 },
    text: { color: c.foreground, fontSize: 13, fontWeight: "500" },
    muted: { color: c.foregroundMuted, fontSize: 13, lineHeight: 19 },
    small: { color: c.foregroundMuted, fontSize: 12 },
    success: { color: c.statusSuccess, fontSize: 13 },
    warning: { color: c.statusWarning, fontSize: 13 },
    error: { color: c.statusDanger, fontSize: 13 },
    code: {
      fontFamily: "monospace",
      fontSize: 13,
      color: c.foreground,
      backgroundColor: c.surface0,
      padding: 10,
      borderRadius: 7,
    },
    field: { gap: 6, flexGrow: 1, flexBasis: 150, minWidth: 130 },
    input: {
      backgroundColor: c.surface0,
      color: c.foreground,
      borderRadius: 8,
      borderColor: c.border,
      borderWidth: 1,
      paddingHorizontal: 10,
      paddingVertical: 10,
      fontSize: 14,
    },
    actions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
    button: {
      paddingVertical: 10,
      paddingHorizontal: 13,
      borderRadius: 8,
      backgroundColor: c.surface2,
    },
    selected: { backgroundColor: c.accent },
    selectedText: { color: c.accentForeground, fontWeight: "600", fontSize: 13 },
    disabled: { opacity: 0.5 },
    pressed: { opacity: 0.7 },
    stack: { gap: 12 },
  });
}
type Styles = ReturnType<typeof styles>;
interface ActionProps {
  s: Styles;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
  danger?: boolean;
}
function Action({ s, label, onPress, disabled, primary, danger }: ActionProps) {
  const style = useCallback(
    ({ pressed }: { pressed: boolean }) => [
      s.button,
      primary && s.selected,
      disabled && s.disabled,
      pressed && s.pressed,
    ],
    [s, primary, disabled],
  );
  const normal = danger ? s.error : s.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={style}
    >
      <Text style={primary ? s.selectedText : normal}>{label}</Text>
    </Pressable>
  );
}
function Field({
  s,
  label,
  value,
  change,
  placeholder,
  secure = false,
  numeric = false,
}: {
  s: Styles;
  label: string;
  value: string;
  change: (value: string) => void;
  placeholder?: string;
  secure?: boolean;
  numeric?: boolean;
}) {
  return (
    <View style={s.field}>
      <Text style={s.text}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        secureTextEntry={secure}
        value={value}
        keyboardType={numeric ? "number-pad" : "default"}
        placeholderTextColor={s.muted.color}
        placeholder={placeholder}
        onChangeText={change}
        style={s.input}
      />
    </View>
  );
}

interface Draft {
  name: string;
  host: string;
  user: string;
  port: string;
  auth: Profile["auth"];
  keyPath: string;
  secret: string;
  remember: boolean;
}
function draftFor(initial?: Saved): Draft {
  return {
    remember: initial?.passwordSaved ?? false,
    name: initial?.name ?? "",
    host: initial?.host ?? "",
    user: initial?.user ?? "",
    port: initial?.port?.toString() ?? "",
    auth: initial?.auth ?? "openssh",
    keyPath: initial?.keyPath ?? "",
    secret: "",
  };
}
function parseDraft(d: Draft, reuse: boolean) {
  const parsed = profile.safeParse({
    name: d.name,
    host: d.host,
    user: d.user,
    port: d.port ? Number(d.port) : undefined,
    auth: d.auth,
    keyPath: d.auth === "key" ? d.keyPath : undefined,
  });
  if (
    !parsed.success ||
    (d.auth !== "openssh" && !d.user.trim()) ||
    (d.port && !/^\d+$/.test(d.port))
  )
    return "missing";
  if (d.auth === "key" && !d.keyPath.trim()) return "enterPath";
  if (d.auth === "password" && !d.secret && !reuse) return "enterPassword";
  return parsed.data;
}

function LoginFields({
  s,
  draft,
  reuse,
  canSavePasswords,
  onChange,
}: {
  s: Styles;
  draft: Draft;
  reuse: boolean;
  canSavePasswords: boolean;
  onChange: (value: Draft) => void;
}) {
  const { t } = useTranslation(messages);
  const fields = useMemo(() => {
    function set(key: Exclude<keyof Draft, "remember">) {
      return (value: string) => onChange({ ...draft, [key]: value });
    }
    return {
      name: set("name"),
      host: (value: string) => {
        const link = /^ssh:\/\/(?:([^@:/\s]+)@)?(?:\[([\da-f:]+)\]|([\w.-]+))(?::(\d+))?\/?$/i.exec(
          value.trim(),
        );
        if (!link) return set("host")(value);
        const [, user, ipv6, hostname, port] = link;
        onChange({
          ...draft,
          host: ipv6 ?? hostname,
          user: user ?? "",
          port: port ?? "",
          secret: "",
        });
      },
      port: set("port"),
      user: set("user"),
      keyPath: set("keyPath"),
      secret: set("secret"),
    };
  }, [draft, onChange]);
  const modes = useMemo(
    () =>
      (["openssh", "agent", "key", "password", "interactive"] as const).map((auth) => ({
        auth,
        select: () => onChange({ ...draft, auth, secret: "" }),
      })),
    [draft, onChange],
  );
  const remember = useCallback(
    (value: boolean) => onChange({ ...draft, remember: value }),
    [draft, onChange],
  );
  const config = draft.auth === "openssh";
  let hint = config ? t("config") : t("credentials");
  if (draft.auth === "password" && draft.remember) hint = t("rememberHint");
  return (
    <View style={s.stack}>
      <View style={s.row}>
        <Field
          s={s}
          label={t("name")}
          value={draft.name}
          change={fields.name}
          placeholder="staging"
        />
        <Field
          s={s}
          label={t("host")}
          value={draft.host}
          change={fields.host}
          placeholder="ssh://deploy@example.com:22"
        />
      </View>
      <View style={s.row}>
        <Field
          s={s}
          label={t("user")}
          value={draft.user}
          change={fields.user}
          placeholder={config ? t("userHint") : "deploy"}
        />
        <Field
          s={s}
          label={t("port")}
          value={draft.port}
          change={fields.port}
          placeholder={config ? t("userHint") : "22"}
          numeric
        />
      </View>
      <Text style={s.text}>{t("auth")}</Text>
      <View style={s.row}>
        {modes.map(({ auth, select }) => (
          <Action key={auth} s={s} label={t(auth)} primary={draft.auth === auth} onPress={select} />
        ))}
      </View>
      {draft.auth === "key" && (
        <View style={s.row}>
          <Field
            s={s}
            label={t("path")}
            value={draft.keyPath}
            change={fields.keyPath}
            placeholder="~/.ssh/id_ed25519"
          />
        </View>
      )}
      {(draft.auth === "key" || draft.auth === "password") && (
        <View style={s.row}>
          <Field
            s={s}
            label={draft.auth === "key" ? t("passphrase") : t("password")}
            value={draft.secret}
            change={fields.secret}
            secure
            placeholder={reuse ? t("reuse") : t("secretHint")}
          />
        </View>
      )}
      {draft.auth === "password" && canSavePasswords && (
        <SettingsSwitch label={t("remember")} value={draft.remember} onValueChange={remember} />
      )}
      <Text style={s.muted}>{hint}</Text>
    </View>
  );
}

function canReusePassword(draft: Draft, initial?: Saved) {
  return (
    !!initial?.passwordSaved &&
    draft.auth === "password" &&
    draft.remember &&
    initial.host === draft.host.trim() &&
    initial.user === draft.user.trim() &&
    (initial.port ?? 22) === Number(draft.port || 22)
  );
}

type Challenge = Exclude<ConnectionResult, { status: "connected" }>;
function Editor({
  initial,
  canSavePasswords,
  s,
  done,
}: {
  initial?: Saved;
  canSavePasswords: boolean;
  s: Styles;
  done: (notice?: string) => void;
}) {
  const { t } = useTranslation(messages);
  const login = useRpc(connect);
  const reply = useRpc(answer);
  const [draft, setDraft] = useState(() => draftFor(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tested, setTested] = useState(false);
  const [challenge, setChallenge] = useState<Challenge>();
  const [answers, setAnswers] = useState<string[]>([]);
  const saving = useRef(false);
  const pending = useRef<string | undefined>(undefined);
  useEffect(
    () => () => {
      if (pending.current) void reply({ id: pending.current, answers: null }).catch(() => {});
    },
    [reply],
  );
  const change = useCallback((value: Draft) => {
    setDraft(value);
    setError("");
    setTested(false);
  }, []);
  const prompts = useMemo(() => {
    if (challenge?.status !== "challenge") return [];
    return challenge.prompts.map((label, i) => ({
      label,
      id: challenge.id + "-" + i,
      change: (value: string) =>
        setAnswers((old) => {
          const next = old.slice();
          next[i] = value;
          return next;
        }),
    }));
  }, [challenge]);
  const reuse = canReusePassword(draft, initial);
  const submit = useCallback(
    async (save: boolean) => {
      setTested(false);
      setError("");
      const p = parseDraft(draft, reuse);
      if (typeof p === "string") return setError(t(p));
      if (challenge?.status === "verify") p.fingerprint = challenge.fingerprint;
      saving.current = save;
      setBusy(true);
      try {
        const result =
          challenge?.status === "challenge"
            ? await reply({ id: challenge.id, answers })
            : await login({
                profile: p,
                original: initial?.name,
                rememberPassword: draft.auth === "password" && draft.remember,
                secret: draft.secret || undefined,
                save,
              });
        pending.current = undefined;
        setAnswers([]);
        if (!result || result.status === "connected") {
          setChallenge(undefined);
          if (save) done(t("saved"));
          else setTested(true);
        } else {
          setChallenge(result);
          if (result.status === "challenge") {
            pending.current = result.id;
            setAnswers(result.prompts.map(() => ""));
          }
        }
      } catch (err) {
        setChallenge(undefined);
        setAnswers([]);
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [draft, reuse, challenge, initial, login, reply, answers, done, t],
  );
  const save = useCallback(() => void submit(true), [submit]);
  const test = useCallback(() => void submit(false), [submit]);
  const proceed = useCallback(() => void submit(saving.current), [submit]);
  const cancel = useCallback(() => done(), [done]);
  const next = challenge?.status === "verify" ? t("verify") : t("reply");
  return (
    <View style={s.card}>
      <Text style={s.title}>{initial?.name ?? t("add")}</Text>
      {busy ? <Text style={s.muted}>{t("wait")}</Text> : null}
      {!busy && !challenge && (
        <LoginFields
          s={s}
          draft={draft}
          onChange={change}
          reuse={reuse}
          canSavePasswords={canSavePasswords}
        />
      )}
      {initial && !challenge && <Text style={s.muted}>{t("unsaved")}</Text>}
      {challenge && (
        <Text selectable style={s.title}>
          {draft.user}@{draft.host}:{draft.port || 22}
        </Text>
      )}
      {challenge?.status === "verify" && (
        <>
          <Text style={s.warning}>{t("trust")}</Text>
          <Text selectable style={s.code}>
            {challenge.fingerprint}
          </Text>
        </>
      )}
      {prompts.length > 0 && <Text style={s.muted}>{t("challenge")}</Text>}
      {prompts.map((q, i) => (
        <View key={q.id} style={s.row}>
          <Field s={s} label={q.label} value={answers[i]} secure change={q.change} />
        </View>
      ))}
      {error && (
        <Text selectable style={s.error}>
          {error}
        </Text>
      )}
      {tested && <Text style={s.success}>{t("tested")}</Text>}
      <View style={s.actions}>
        <Action
          s={s}
          label={challenge ? next : t("save")}
          primary
          disabled={busy}
          onPress={challenge ? proceed : save}
        />
        {!challenge && <Action s={s} label={t("test")} onPress={test} disabled={busy} />}
        <Action s={s} label={t("cancel")} onPress={cancel} disabled={busy} />
      </View>
    </View>
  );
}

type Saved = Snapshot["profiles"][number];
type Change = RpcInput<typeof manage>;
function serverStatus(server: Saved, hidden: boolean) {
  if (hidden) return "hidden";
  if (server.auth === "openssh") return "openssh";
  if (server.onDemand) return "onDemand";
  return server.unlocked ? "ready" : "locked";
}

function ServerCard({
  s,
  server,
  agentId,
  onEdit,
  change,
  busy,
}: {
  s: Styles;
  server: Saved;
  agentId?: string;
  onEdit: (p: Saved) => void;
  change: (action: Change) => void;
  busy: boolean;
}) {
  const { t } = useTranslation(messages);
  const [remove, setRemove] = useState(false);
  const { enabled, unlocked, name } = server;
  const edit = useCallback(() => onEdit(server), [server, onEdit]);
  const forget = useCallback(() => change({ action: "forget", name }), [change, name]);
  const toggle = useCallback(() => {
    if (agentId) change({ action: "visibility", name, agentId, enabled: !enabled });
  }, [change, name, agentId, enabled]);
  const lock = useCallback(() => change({ action: "lock", name }), [change, name]);
  const confirm = useCallback(() => {
    if (remove) change({ action: "remove", name });
    setRemove(!remove);
  }, [remove, change, name]);
  const cancel = useCallback(() => setRemove(false), []);
  const hidden = !!agentId && !enabled;
  const status = t(serverStatus(server, hidden));
  return (
    <View style={s.card}>
      <View style={s.row}>
        <Icon name={hidden ? "EyeOff" : "Terminal"} color={s.muted.color} size={18} />
        <Text style={s.heading}>{name}</Text>
        <Text style={unlocked && !hidden ? s.success : s.muted}>{status}</Text>
      </View>
      <Text selectable style={s.muted}>
        {destination(server)} · {t(server.auth)}
      </Text>
      {server.passwordSaved && <Text style={s.muted}>{t("passwordSaved")}</Text>}
      {server.passwordSaved && !server.fingerprint && (
        <Text style={s.warning}>{t("needsFingerprint")}</Text>
      )}
      {server.fingerprint && (
        <Text selectable style={s.small}>
          {server.fingerprint}
        </Text>
      )}
      {remove && <Text style={s.warning}>{t("removeConfirm")}</Text>}
      <View style={s.actions}>
        {remove ? (
          <Action s={s} label={t("cancel")} disabled={busy} onPress={cancel} />
        ) : (
          <>
            {agentId && (
              <Action
                s={s}
                primary={!enabled}
                disabled={busy}
                label={enabled ? t("disable") : t("enable")}
                onPress={toggle}
              />
            )}
            <Action
              s={s}
              label={unlocked ? t("edit") : t("connect")}
              primary={!unlocked}
              disabled={busy}
              onPress={edit}
            />
            {server.passwordSaved && (
              <Action s={s} label={t("forget")} disabled={busy} onPress={forget} />
            )}
            {unlocked && server.auth !== "openssh" && (
              <Action s={s} label={t("lock")} disabled={busy} onPress={lock} />
            )}
          </>
        )}
        <Action s={s} label={t("remove")} disabled={busy} danger onPress={confirm} />
      </View>
    </View>
  );
}

export function Servers({ theme, host, params, navigation }: PluginScreenProps) {
  const { t } = useTranslation(messages);
  const s = useMemo(() => styles(theme.colors), [theme.colors]);
  const agentId = params.agentId;
  const back = useCallback(
    () => navigation?.openAgent({ agentId, serverId: host.id }),
    [navigation, agentId, host.id],
  );
  const [state, setState] = useState<Snapshot>();
  const subscription = useSubscription(watch, { agentId }, setState);
  const [edit, setEdit] = useState<Saved | null>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const update = useRpc(manage);
  const change = useCallback(
    async (input: Change) => {
      setBusy(true);
      setError("");
      setNotice("");
      try {
        await update(input);
        const notices = {
          forget: "forgotten",
          lock: "disconnected",
          remove: "removed",
          visibility: "changed",
          decide: "changed",
        } as const;
        setNotice(t(notices[input.action]));
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [update, t],
  );
  const open = useCallback((p: Saved | null) => {
    setError("");
    setNotice("");
    setEdit(p);
  }, []);
  const add = useCallback(() => open(null), [open]);
  const done = useCallback((msg?: string) => {
    setEdit(undefined);
    setNotice(msg ?? "");
  }, []);
  if (subscription.status === "error")
    return (
      <Text selectable style={s.error}>
        {subscription.error.message}
      </Text>
    );
  if (subscription.status !== "live" || !state) return <Text style={s.muted}>{t("waiting")}</Text>;
  return (
    <ScrollView style={s.page} keyboardShouldPersistTaps="handled">
      <View style={s.body}>
        <View style={s.row}>
          <Icon name="Server" size={20} color={theme.colors.accent} />
          <Text style={s.heading}>{t("title")}</Text>
          {agentId && navigation && edit === undefined && (
            <Action s={s} label={t("back")} onPress={back} />
          )}
          {edit === undefined && <Action s={s} label={t("add")} onPress={add} primary />}
        </View>
        <Text style={s.muted}>
          {host.label} · {agentId ? t("scope") : t("help")}
        </Text>
        {edit !== undefined ? (
          <Editor
            s={s}
            canSavePasswords={state.canSavePasswords}
            initial={edit ?? undefined}
            done={done}
          />
        ) : (
          <>
            {error && <Text style={s.error}>{error}</Text>}
            {notice && <Text style={s.success}>{notice}</Text>}
            {!state.profiles.length && (
              <View style={s.card}>
                <Text style={s.muted}>{t("empty")}</Text>
              </View>
            )}
            {state.profiles.map((p) => (
              <ServerCard
                key={p.name}
                server={p}
                agentId={agentId}
                s={s}
                busy={busy}
                onEdit={open}
                change={change}
              />
            ))}
          </>
        )}
      </View>
    </ScrollView>
  );
}

function ApprovalCard({ item, s }: { item: Approval; s: Styles }) {
  const { t } = useTranslation(messages);
  const update = useRpc(manage);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const decide = useCallback(
    async (allow: boolean) => {
      setBusy(true);
      try {
        await update({ action: "decide", id: item.id, allow });
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setBusy(false);
      }
    },
    [update, item.id],
  );
  const allow = useCallback(() => void decide(true), [decide]);
  const deny = useCallback(() => void decide(false), [decide]);
  const style = useMemo(() => [s.card, s.prompt], [s]);
  return (
    <View style={style}>
      <Text style={s.title}>
        {t("pending")} · {item.server}
      </Text>
      <Text selectable style={s.muted}>
        {item.destination} · {item.timeoutSeconds}s
      </Text>
      <Text selectable style={s.code}>
        {item.command}
      </Text>
      <Text style={s.small}>{t("timer")}</Text>
      {error && <Text style={s.error}>{error}</Text>}
      <View style={s.actions}>
        <Action s={s} label={t("allow")} disabled={busy} primary onPress={allow} />
        <Action s={s} label={t("deny")} disabled={busy} danger onPress={deny} />
      </View>
    </View>
  );
}
export function Approvals({ agentId, theme }: PluginChatFooterItemProps) {
  const [state, setState] = useState<Snapshot>();
  const sub = useSubscription(watch, { agentId, approvalsOnly: true }, setState);
  const s = useMemo(() => styles(theme.colors), [theme.colors]);
  if (sub.status !== "live") return null;
  return (
    state?.pending
      .filter((item) => item.agentId === agentId)
      .map((item) => <ApprovalCard key={item.id} s={s} item={item} />) ?? null
  );
}
