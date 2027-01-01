import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { CompactAttachments } from "@/components/compact-attachments";
import { contentEntry } from "@/components/compact-attachments/entries";
import { MaterialFileIcon } from "@/components/material-file-icon";
import { useHostQuery } from "@/data/host-query";
import { useLibraryCopy } from "./common";

interface Props {
  serverId: string;
  workspaceId: string;
  active: boolean;
  startedAt: Date | null;
  open: (file: string) => void;
}

/** Only report changes during a live turn observed by this chat. Opening old history never initiates a scan. */
export function TurnDocuments({ serverId, workspaceId, active, startedAt, open }: Props) {
  const copy = useLibraryCopy();
  const start = useRef<number | null>(null);
  const [window, setWindow] = useState<{ from: number; to: number } | null>(null);
  useEffect(() => {
    if (active) {
      start.current = startedAt?.getTime() ?? start.current ?? Date.now();
      setWindow(null);
    } else if (start.current !== null) {
      setWindow({ from: start.current, to: Date.now() });
      start.current = null;
    }
  }, [active, startedAt]);
  const result = useHostQuery({
    serverId,
    queryKey: ["documents", serverId, workspaceId],
    read: (client, { signal }) => client.previewDocument(workspaceId, { op: "list" }, signal),
    enabled: !!window,
    staleTimeMs: 0,
    dataShape: "value",
    retry: false,
    refetchOnWindowFocus: false,
  });
  if (!window || active || result.data?.kind !== "list") return null;
  const recent = result.data.files.filter(
    (file) => file.modified >= window.from && file.modified <= window.to,
  );
  if (!recent.length) return null;
  const entries = recent.slice(0, 4).map(({ path }) => {
    const name = path.slice(path.lastIndexOf("/") + 1);
    const dot = name.lastIndexOf(".");
    const type = name.slice(dot + 1).toUpperCase();
    return contentEntry({
      key: path,
      content: {
        icon: <MaterialFileIcon fileName={name} size={16} />,
        title: name.slice(0, dot),
        subtitle: path,
      },
      type,
      kind: { type: "file", fileType: type },
      open: { type: "call", run: () => open(path) },
      openLabel: `${copy.open} ${path}`,
      onRemove: null,
      removeLabel: "",
    });
  });
  return (
    <View style={styles.group}>
      <Text style={styles.label}>
        {copy.updatedDocuments} · {entries.length < recent.length ? `${entries.length}/` : ""}
        {recent.length}
      </Text>
      <CompactAttachments entries={entries} listPlacement="top-start" />
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  group: { marginTop: theme.spacing[4], gap: theme.spacing[2], minWidth: 0 },
  label: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
  },
}));
