import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useHostQuery } from "@/data/host-query";
import { Button } from "@/components/ui/button";
import { styles as s, useLibraryCopy } from "./common";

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
  const links = recent
    .slice(0, 4)
    .map((file) => ({ path: file.path, show: () => open(file.path) }));
  return (
    <View style={s.card}>
      <Text style={s.accent}>
        {copy.changed} · {copy.documents} ({recent.length})
      </Text>
      {links.map((file) => (
        <Button key={file.path} size="sm" onPress={file.show} numberOfLines={1}>
          {file.path}
        </Button>
      ))}
    </View>
  );
}
