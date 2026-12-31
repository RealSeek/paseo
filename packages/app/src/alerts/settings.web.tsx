import { alertLabels } from "./labels";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  SettingsInput,
  SettingsAction,
} from "@/components/settings";
import { Button } from "@/components/ui/button";
import { events, sounds, type AlertEvent, type AlertSound, type Rule } from "./model";
import { useAlerts } from "./preferences.web";
import { testAlert } from "./delivery.web";

function useCopy() {
  return alertLabels(useTranslation().i18n.language);
}
function options<K extends keyof ReturnType<typeof alertLabels>>(
  t: ReturnType<typeof alertLabels>,
  keys: readonly K[],
) {
  return keys.map((value) => ({ label: t[value], value }));
}
function Count({
  field,
  label,
  values,
  unit = "",
}: {
  field: "idle" | "seconds" | "volume" | "limit";
  label: string;
  values: readonly number[];
  unit?: string;
}) {
  const t = useCopy();
  const value = useAlerts((state) => state[field]);
  const set = useCallback(
    (next: string) => useAlerts.getState().update({ [field]: Number(next) }),
    [field],
  );
  const items = values.map((n) => ({
    label: n === 0 && field === "idle" ? t.never : n + " " + unit,
    value: String(n),
  }));
  return <SettingsSelect label={label} options={items} value={String(value)} onValueChange={set} />;
}
function Tone({ kind }: { kind: AlertEvent }) {
  const t = useCopy();
  const sound = useAlerts((state) => state.tones[kind]);
  const [error, setError] = useState("");
  const change = useCallback(
    (value: AlertSound) => {
      const { tones, update } = useAlerts.getState();
      update({ tones: { ...tones, [kind]: value } });
    },
    [kind],
  );
  const test = useCallback(() => testAlert(kind, t[kind]), [kind, t]);
  const choose = useCallback(() => {
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = "audio/*";
    picker.addEventListener("change", () => {
      const file = picker.files?.[0];
      if (!file) return;
      if (!file.type.startsWith("audio/") || file.size > 1024 * 1024) {
        setError(t.invalid);
        return;
      }
      const reader = new FileReader();
      reader.addEventListener("error", () => setError(t.invalid));
      reader.addEventListener("load", () => {
        try {
          localStorage.setItem("paseo.alerts.audio." + kind, String(reader.result));
          change("custom");
          setError("");
        } catch (err) {
          setError(String(err));
        }
      });
      reader.readAsDataURL(file);
    });
    picker.click();
  }, [kind, change, t]);
  const select = useCallback(
    (value: AlertSound) => {
      if (value === "custom") choose();
      else change(value);
    },
    [change, choose],
  );
  const actions = (
    <View style={s.row}>
      {sound === "custom" && (
        <Button size="sm" variant="outline" onPress={choose}>
          {t.upload}
        </Button>
      )}
      <Button size="sm" variant="ghost" onPress={test}>
        {t.preview}
      </Button>
    </View>
  );
  return (
    <View style={s.row}>
      <View style={s.fill}>
        <SettingsSelect
          label={t[kind]}
          error={error || null}
          value={sound}
          onValueChange={select}
          options={options(t, sounds)}
        />
      </View>
      {actions}
    </View>
  );
}
function RuleEditor() {
  const t = useCopy();
  const { rules, update } = useAlerts();
  const [kind, setKind] = useState<Rule["kind"]>("provider");
  const [value, setValue] = useState("");
  const [sound, setSound] = useState<AlertSound>("silent");
  const add = useCallback(() => {
    const key = value.trim();
    if (key)
      update({
        rules: [
          ...rules.filter((r) => r.kind !== kind || r.value !== key),
          { kind, value: key, sound },
        ],
      });
  }, [update, rules, kind, value, sound]);
  const list = rules.map((rule) => ({
    rule,
    remove: () => update({ rules: rules.filter((item) => item !== rule) }),
  }));
  return (
    <SettingsSection title={t.rules}>
      <SettingsCard>
        <SettingsSelect<Rule["kind"]>
          label={t.match}
          value={kind}
          options={options(t, ["provider", "project"])}
          onValueChange={setKind}
          hint={t.ruleHint}
        />
        <SettingsInput label={t.value} initialValue={value} onChangeText={setValue} />
        <SettingsSelect<AlertSound>
          label={t.ruleSound}
          value={sound}
          options={options(t, ["ping", "bell", "drop", "silent", "off"])}
          onValueChange={setSound}
        />
        <SettingsRow label={t[kind]}>
          <Button disabled={!value.trim()} onPress={add}>
            {t.add}
          </Button>
        </SettingsRow>
        {list.map(({ rule, remove }) => (
          <SettingsAction
            key={rule.kind + rule.value}
            label={rule.value}
            hint={t[rule.kind] + " · " + t[rule.sound]}
            actionLabel={t.remove}
            onPress={remove}
          />
        ))}
      </SettingsCard>
    </SettingsSection>
  );
}
export function AlertSettings() {
  const t = useCopy();
  const prefs = useAlerts();
  const { update } = prefs;
  const enable = useCallback((enabled: boolean) => update({ enabled }), [update]);
  const setMode = useCallback((mode: typeof prefs.mode) => update({ mode }), [update]);
  const background = useCallback((display: typeof prefs.display) => update({ display }), [update]);
  const setCorner = useCallback((corner: typeof prefs.corner) => update({ corner }), [update]);
  const skip = useCallback((skipFocused: boolean) => update({ skipFocused }), [update]);
  const children = useCallback((subagents: boolean) => update({ subagents }), [update]);
  return (
    <>
      <SettingsSection title={t.title}>
        <SettingsCard>
          <SettingsSwitch
            label={t.enable}
            value={prefs.enabled}
            hint={t.hint}
            onValueChange={enable}
          />
          {prefs.enabled && (
            <>
              <SettingsSelect
                label={t.style}
                value={prefs.mode}
                options={options(t, ["both", "visual", "sound", "mute"])}
                onValueChange={setMode}
              />
              <SettingsSelect
                label={t.background}
                value={prefs.display}
                options={options(t, ["floating", "system", "app"])}
                onValueChange={background}
              />
              <SettingsSwitch label={t.skip} value={prefs.skipFocused} onValueChange={skip} />
              <SettingsSwitch label={t.children} value={prefs.subagents} onValueChange={children} />
              <Count label={t.idle} field="idle" values={[0, 3, 5, 10, 15, 30]} unit={t.minutes} />
              <Count label={t.volume} field="volume" values={[0, 10, 25, 50, 75, 100]} unit="%" />
              <SettingsSelect
                label={t.corner}
                value={prefs.corner}
                options={options(t, ["top", "bottom"])}
                onValueChange={setCorner}
              />
              <Count
                label={t.duration}
                field="seconds"
                values={[3, 6, 10, 15, 20, 30]}
                unit={t.seconds}
              />
              <Count label={t.limit} field="limit" values={[1, 2, 3, 4, 5, 6]} />
            </>
          )}
        </SettingsCard>
      </SettingsSection>
      {prefs.enabled && (
        <>
          <SettingsSection title={t.tone}>
            <SettingsCard>
              {events.map((kind) => (
                <Tone key={kind} kind={kind} />
              ))}
            </SettingsCard>
          </SettingsSection>
          <RuleEditor />
        </>
      )}
    </>
  );
}
const s = StyleSheet.create((theme) => ({
  fill: { flex: 1, minWidth: 0 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingRight: theme.spacing[2],
  },
}));
