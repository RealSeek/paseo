import { useCallback, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { mediaExtensions } from "@getpaseo/protocol/workspace-library";
import { Button } from "@/components/ui/button";
import { FormTextInput } from "@/components/ui/form-field";
import { useHostQuery } from "@/data/host-query";
import { usePaneContext } from "@/panels/pane-context";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { formatFileSize } from "@/utils/format-file-size";
import { styles as s, useLibraryCopy } from "./common";

interface Marks {
  revisions: Record<string, number>;
  toggle: (key: string, modified: number) => void;
}
export const useDocumentMarks = create<Marks>()(
  persist(
    (set) => ({
      revisions: {},
      toggle: (key, modified) =>
        set((state) => {
          const revisions = { ...state.revisions };
          if (revisions[key] === modified) delete revisions[key];
          else revisions[key] = modified;
          return { revisions };
        }),
    }),
    { name: "paseo.document-reviews", storage: createJSONStorage(() => AsyncStorage) },
  ),
);

const groups = ["all", "pending", "office", "data", "pictures", "media", "web"] as const;
type Group = (typeof groups)[number];
function group(ext: string): Group {
  if (["docx", "pdf", "pptx", "md", "markdown"].includes(ext)) return "office";
  if (["csv", "tsv", "jsonl", "ndjson", "xlsx", "parquet"].includes(ext)) return "data";
  if (mediaExtensions.includes(ext)) return "media";
  if (["htm", "html"].includes(ext)) return "web";
  return "pictures";
}

function Entry({
  path,
  modified,
  size,
  extension,
  review,
  onOpen,
}: {
  path: string;
  modified: number;
  size: number;
  extension: string;
  review?: number;
  onOpen: (path: string) => void;
}) {
  const copy = useLibraryCopy();
  const { workspace } = usePaneContext();
  const toggle = useDocumentMarks((state) => state.toggle);
  const mark = useCallback(
    () => toggle(workspace.key + ":" + path, modified),
    [toggle, workspace.key, path, modified],
  );
  const open = useCallback(() => onOpen(path), [path, onOpen]);
  const index = path.lastIndexOf("/");
  const done = review === modified;
  return (
    <View style={s.card}>
      <View style={s.row}>
        <Text style={s.accent}>{extension.toUpperCase()}</Text>
        <Text style={s.muted}>
          {formatFileSize(size)} · {new Date(modified).toLocaleString()}
        </Text>
      </View>
      <Text style={s.title} selectable>
        {path.slice(index + 1)}
      </Text>
      {index > 0 && (
        <Text style={s.muted} numberOfLines={1} ellipsizeMode="head">
          {path.slice(0, index)}
        </Text>
      )}
      <View style={s.row}>
        <Button size="sm" onPress={open}>
          {copy.open}
        </Button>
        <Button size="sm" variant={done ? "secondary" : "ghost"} onPress={mark}>
          {done ? "✓ " + copy.reviewed : copy.mark}
        </Button>
        {!!review && !done && <Text style={s.accent}>{copy.changed}</Text>}
      </View>
    </View>
  );
}

export function Documents({ onOpen }: { onOpen: (path: string) => void }) {
  const copy = useLibraryCopy();
  const { workspace } = usePaneContext();
  const { serverId, workspaceId } = workspace;
  const [filter, setFilter] = useState("");
  const [selected, select] = useState<Group>("all");
  const [limit, setLimit] = useState(40);
  const marks = useDocumentMarks((state) => state.revisions);
  const active = useRetainedPanelActive();
  const query = useHostQuery({
    serverId,
    enabled: active,
    queryKey: ["documents", serverId, workspaceId],
    read: (client, { signal }) => client.previewDocument(workspaceId, { op: "list" }, signal),
    dataShape: "value",
    staleTimeMs: 5000,
    refetchInterval: 30000,
    retry: false,
  });
  const reload = useCallback(() => void query.refetch(), [query]);
  const more = useCallback(() => setLimit((old) => old + 40), []);
  const filters = useMemo(
    () =>
      groups.map((value) => ({
        value,
        choose: () => {
          select(value);
          setLimit(40);
        },
      })),
    [],
  );
  const files = useMemo(() => {
    if (query.data?.kind !== "list") return [];
    const term = filter.toLowerCase();
    return query.data.files.flatMap((file) => {
      const extension = file.path.split(".").pop()!.toLowerCase();
      const review = marks[workspace.key + ":" + file.path];
      const modified = Math.trunc(file.modified);
      if (!file.path.toLowerCase().includes(term)) return [];
      if (
        selected === "pending"
          ? modified === review
          : selected !== "all" && group(extension) !== selected
      )
        return [];
      return [{ ...file, extension, modified, review }];
    });
  }, [filter, marks, query.data, selected, workspace.key]);
  return (
    <View style={s.fill}>
      <View style={s.toolbar}>
        <FormTextInput
          style={s.input}
          size="sm"
          placeholder={copy.filter}
          onChangeText={setFilter}
        />
        <Button variant="ghost" size="sm" onPress={reload} loading={query.isFetching}>
          {copy.refresh}
        </Button>
      </View>
      <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
        <View style={s.row}>
          {filters.map(({ value, choose }) => (
            <Button
              key={value}
              size="sm"
              variant={selected === value ? "default" : "ghost"}
              onPress={choose}
            >
              {copy[value]}
            </Button>
          ))}
        </View>
        <Text style={s.muted}>
          {copy.recent} · {files.length}
        </Text>
        {query.error && (
          <Text style={s.error} selectable>
            {query.error.message}
          </Text>
        )}
        {query.data?.kind === "list" && query.data.truncated && (
          <Text style={s.muted}>{copy.truncated}</Text>
        )}
        {query.isSuccess && !files.length && <Text style={s.muted}>{copy.empty}</Text>}
        {files.slice(0, limit).map((file) => (
          <Entry key={file.path} {...file} onOpen={onOpen} />
        ))}
        {limit < files.length && <Button onPress={more}>{copy.more}</Button>}
      </ScrollView>
    </View>
  );
}
