import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useFileDownload } from "@/hooks/use-file-download";
import { useWorkspaceDirectory } from "@/stores/session-store-hooks";
import { Image } from "expo-image";
import type { DocumentResult } from "@getpaseo/protocol/workspace-library";
import { Button } from "@/components/ui/button";
import { FormTextInput } from "@/components/ui/form-field";
import { ZoomableImage } from "@/components/zoomable-viewport/image";
import { useHostQuery } from "@/data/host-query";
import { useHostFeature } from "@/runtime/host-features";
import { usePaneContext } from "@/panels/pane-context";
import type { BuiltinFilePanelProps } from "@/file-panels/panels";
import { useChatDraft, useLibraryCopy, styles as s } from "./common";
import { useDocumentMarks } from "./library";

type Table = Extract<DocumentResult, { kind: "table" }>;
function columnName(index: number) {
  let label = "";
  for (let i = index + 1; i > 0; i = Math.floor((i - 1) / 26))
    label = String.fromCharCode(65 + ((i - 1) % 26)) + label;
  return label;
}
function Grid({ data }: { data: Table }) {
  const copy = useLibraryCopy();
  const numberedRows = data.rows.map((values, offset) => ({
    values,
    number: data.page * 100 + offset + 1,
  }));
  const width = Math.max(data.headers.length, ...data.rows.map((row) => row.length));
  const columns = Array.from({ length: width }, (_, i) => data.headers[i] ?? columnName(i));
  return (
    <ScrollView horizontal style={s.fill}>
      <ScrollView key={data.page} stickyHeaderIndices={[0]}>
        <View style={[s.tableRow, s.heading]}>
          <Text style={[s.cell, s.index]}>#</Text>
          {columns.map((title, i) => (
            <Text key={columnName(i)} selectable style={[s.cell, s.title]}>
              {title}
            </Text>
          ))}
        </View>
        {numberedRows.map(({ values: row, number }) => (
          <View key={number} style={s.tableRow}>
            <Text style={[s.cell, s.index]}>{number}</Text>
            {columns.map((_, c) => (
              <Text key={columnName(c)} style={s.cell} selectable>
                {row[c]}
              </Text>
            ))}
          </View>
        ))}
        {data.truncated && <Text style={s.muted}>{copy.truncated}</Text>}
      </ScrollView>
    </ScrollView>
  );
}

export function DocumentPanel({ file, workspaceId, host, params }: BuiltinFilePanelProps) {
  const copy = useLibraryCopy();
  const { workspace } = usePaneContext();
  const [showText, setShowText] = useState(false);
  const [editing, setEditing] = useState(false);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const draft = useChatDraft();
  const root = useWorkspaceDirectory(host.id, workspaceId);
  const downloadFile = useFileDownload({
    serverId: host.id,
    workspaceId,
    workspaceRoot: root ?? "",
  });
  const download = useCallback(
    () => downloadFile({ fileName: file.name, path: params.path }),
    [downloadFile, file.name, params.path],
  );
  const key = workspace.key + ":" + params.path;
  const modified = Date.parse(file.modifiedAt);
  const reviewed = useDocumentMarks((state) => state.revisions[key] === modified);
  const toggle = useDocumentMarks((state) => state.toggle);
  const mark = useCallback(() => toggle(key, modified), [key, modified, toggle]);

  const {
    query,
    data,
    page,
    setPage,
    sheet,
    setSheet,
    find,
    setFind,
    unlock,
    typePassword,
    enabled,
  } = usePreview({ file, host, workspaceId, params });
  const matches = data?.kind === "page" ? data.matches : undefined;
  const sheets = data?.kind === "table" ? data.sheets : undefined;
  const previous = useCallback(() => setPage((old) => Math.max(0, old - 1)), [setPage]);
  const next = useCallback(() => setPage((old) => old + 1), [setPage]);
  const textView = useCallback(() => setShowText((old) => !old), []);
  const review = useCallback(() => setEditing((old) => !old), []);
  const unit =
    ({ pptx: copy.slide, docx: copy.section } as Record<string, string>)[file.extension] ??
    copy.page;
  const position = [sheets?.[sheet], unit + " " + (page + 1)].filter(Boolean).join(" · ");
  const note = notes[position] ?? "";
  const changeNote = useCallback(
    (value: string) => setNotes((old) => ({ ...old, [position]: value })),
    [position],
  );
  const summary = Object.entries(notes)
    .filter(([, value]) => value.trim())
    .map(([place, value]) => place + " — " + value.trim())
    .join("\n");
  const send = useCallback(
    () => draft(copy.note + " · " + params.path + "\n" + summary),
    [copy, draft, params.path, summary],
  );
  const retry = useCallback(() => void query.refetch(), [query]);
  if (!enabled) return <Text style={s.muted}>{copy.unsupported}</Text>;
  return (
    <View style={s.fill}>
      <DocumentToolbar
        page={page}
        pages={data?.pages}
        unit={unit}
        download={download}
        previous={previous}
        next={next}
        extension={file.extension}
        showText={showText}
        textView={textView}
        editing={editing}
        review={review}
        mark={mark}
        reviewed={reviewed}
      />
      {!["heif", "heic", "tiff", "tif", "parquet"].includes(file.extension) && (
        <Find find={find} setFind={setFind} setPage={setPage} matches={matches} page={page} />
      )}
      {editing && (
        <View style={s.toolbar}>
          <FormTextInput
            multiline
            style={s.input}
            resetKey={position}
            initialValue={note}
            placeholder={position}
            onChangeText={changeNote}
          />
          <Button size="sm" disabled={!summary} onPress={send}>
            {copy.draft}
          </Button>
        </View>
      )}
      {query.isPending && <Text style={s.muted}>{copy.loading}</Text>}
      {query.error && (
        <View style={s.body}>
          <Text style={s.error} selectable>
            {query.error.message}
          </Text>
          {file.extension === "pdf" && (
            <View style={s.row}>
              <FormTextInput
                secureTextEntry
                placeholder={copy.password}
                onChangeText={typePassword}
                style={s.input}
              />
              <Button onPress={unlock}>{copy.unlock}</Button>
            </View>
          )}
          <Button onPress={retry}>{copy.retry}</Button>
        </View>
      )}
      {data && (
        <Body
          data={data}
          showText={showText}
          file={file}
          setSheet={setSheet}
          sheet={sheet}
          setPage={setPage}
        />
      )}
    </View>
  );
}

function Find({
  find,
  setFind,
  setPage,
  matches,
  page,
}: {
  find: string;
  setFind: (value: string) => void;
  setPage: (value: number) => void;
  matches?: number[];
  page: number;
}) {
  const copy = useLibraryCopy();
  const [search, setSearch] = useState(find);
  const runSearch = useCallback(() => {
    setFind(search.trim());
    setPage(0);
  }, [search, setFind, setPage]);
  const clear = useCallback(() => {
    setSearch("");
    setFind("");
    setPage(0);
  }, [setFind, setPage]);
  const goToMatch = useCallback(() => {
    if (matches?.length) setPage(matches.find((index) => index > page) ?? matches[0]);
  }, [matches, page, setPage]);

  return (
    <View style={s.toolbar}>
      <FormTextInput
        size="sm"
        style={s.input}
        resetKey={find}
        initialValue={search}
        onChangeText={setSearch}
        onSubmitEditing={runSearch}
        placeholder={copy.find}
      />
      <Button size="sm" onPress={runSearch}>
        {copy.search}
      </Button>
      {find !== "" && (
        <Button size="sm" onPress={clear} variant="ghost">
          {copy.reset}
        </Button>
      )}
      {matches && (
        <Button size="sm" disabled={!matches.length} onPress={goToMatch}>
          {matches.length ? matches.length + " " + copy.matches + " ›" : copy.noMatches}
        </Button>
      )}
    </View>
  );
}

function Body({
  data,
  showText,
  file,
  setSheet,
  sheet,
  setPage,
}: {
  data: Exclude<DocumentResult, { kind: "list" }>;
  showText: boolean;
  file: BuiltinFilePanelProps["file"];
  setSheet: (n: number) => void;
  sheet: number;
  setPage: (n: number) => void;
}) {
  const copy = useLibraryCopy();
  const page = data.page;
  const sheets = data.kind === "table" ? data.sheets : undefined;
  const tabs = useMemo(
    () =>
      sheets?.map((name, index) => ({
        name,
        index,
        select: () => {
          setSheet(index);
          setPage(0);
        },
      })),
    [sheets, setPage, setSheet],
  );

  return (
    <>
      {data?.kind === "table" && (
        <>
          <View style={s.toolbar}>
            {tabs?.map((tab) => (
              <Button
                key={tab.index}
                size="sm"
                variant={sheet === tab.index ? "default" : "ghost"}
                onPress={tab.select}
              >
                {tab.name}
              </Button>
            ))}
            <Text style={s.muted}>
              {data.total} {copy.rows}
            </Text>
          </View>
          <Grid data={data} />
        </>
      )}
      {data?.kind === "page" &&
        file.extension !== "docx" &&
        file.extension !== "pptx" &&
        !showText &&
        data.images[0] && (
          <ZoomableImage
            key={page}
            uri={data.images[0]}
            suggestedFileName={file.name + "-" + (page + 1) + ".png"}
          />
        )}
      {data?.kind === "page" &&
        (showText || file.extension === "docx" || file.extension === "pptx") && (
          <ScrollView key={page} contentContainerStyle={s.body}>
            <Text selectable style={s.text}>
              {data.text || copy.empty}
            </Text>
            {!showText &&
              data.images.map((image) => (
                <Image
                  key={image.slice(-100)}
                  source={image}
                  style={s.picture}
                  contentFit="contain"
                />
              ))}
          </ScrollView>
        )}
    </>
  );
}

function usePreview({
  file,
  host,
  workspaceId,
  params,
}: Pick<BuiltinFilePanelProps, "file" | "host" | "workspaceId" | "params">) {
  const enabled = useHostFeature(host.id, "workspaceLibrary");
  const [page, setPage] = useState(0);
  const [sheet, setSheet] = useState(0);

  const [find, setFind] = useState("");
  const [password, typePassword] = useState("");
  const [access, setAccess] = useState({ password: "", attempt: 0 });

  const unlock = useCallback(
    () => setAccess((last) => ({ password, attempt: last.attempt + 1 })),
    [password],
  );

  const [revision, setRevision] = useState(0);
  const viewer = useId();
  useEffect(
    () =>
      file.watch(() => {
        setRevision((old) => old + 1);
        setPage(0);
        setSheet(0);
      }),
    [file, setPage, setSheet],
  );
  const query = useHostQuery({
    serverId: host.id,
    enabled,
    queryKey: [
      "document",
      host.id,
      workspaceId,
      params.path,
      viewer,
      revision,
      access.attempt,
      sheet,
      page,
      find,
    ],
    read: (client, { signal }) =>
      client.previewDocument(
        workspaceId,
        {
          op: "read",
          path: params.path,
          page,
          sheet,
          find: find || undefined,
          password: access.password || undefined,
        },
        signal,
      ),
    staleTimeMs: "untilInvalidated",
    retry: false,
    gcTime: 0,
    dataShape: "value",
  });
  const data = query.data?.kind !== "list" ? query.data : null;
  return {
    query,
    data,
    page,
    setPage,
    sheet,
    setSheet,
    find,
    setFind,
    unlock,
    typePassword,
    enabled,
  };
}

function DocumentToolbar({
  page,
  pages,
  unit,
  download,
  previous,
  next,
  extension,
  showText,
  textView,
  editing,
  review,
  mark,
  reviewed,
}: {
  page: number;
  pages?: number;
  unit: string;
  download: () => void;
  previous: () => void;
  next: () => void;
  extension: string;
  showText: boolean;
  textView: () => void;
  editing: boolean;
  review: () => void;
  mark: () => void;
  reviewed: boolean;
}) {
  const copy = useLibraryCopy();
  return (
    <View style={s.toolbar}>
      <Button
        size="sm"
        accessibilityLabel={copy.previous}
        disabled={!pages || page === 0}
        onPress={previous}
      >
        ‹
      </Button>
      <Text style={s.muted}>
        {unit} {page + 1} / {pages ?? "…"}
      </Text>
      <Button
        size="sm"
        accessibilityLabel={copy.next}
        disabled={!pages || page + 1 >= pages}
        onPress={next}
      >
        ›
      </Button>
      {extension === "pdf" && (
        <Button size="sm" variant={showText ? "default" : "ghost"} onPress={textView}>
          {copy.text}
        </Button>
      )}
      <Button size="sm" variant={editing ? "default" : "ghost"} onPress={review}>
        {copy.note}
      </Button>
      <Button size="sm" variant="ghost" disabled={!pages} onPress={mark}>
        {reviewed ? "✓ " + copy.reviewed : copy.mark}
      </Button>
      <Button variant="ghost" size="sm" onPress={download}>
        {copy.download}
      </Button>
    </View>
  );
}
