import { useCallback, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import type { GithubItem, GithubQuery, GithubResult } from "@getpaseo/protocol/workspace-library";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { useHostQuery } from "@/data/host-query";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { Button } from "@/components/ui/button";
import { FormTextInput } from "@/components/ui/form-field";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { usePaneContext } from "@/panels/pane-context";
import { useCheckoutStatusQuery } from "@/git/use-status-query";
import { useWorkspaceDirectory } from "@/stores/session-store-hooks";
import { parseGitHubRemoteUrl } from "@getpaseo/protocol/git-remote";
import { confirmDialog } from "@/utils/confirm-dialog";
import { openExternalUrl } from "@/utils/open-external-url";
import { styles as s, useChatDraft, useLibraryCopy } from "./common";

type Kind = "pr" | "issue" | "discussion" | "project";
type Detail = Extract<GithubResult, { kind: "detail" }>;
type Change = Extract<GithubQuery, { op: "label" | "approve" | "merge" }>;
const useOwners = create<{
  owners: Record<string, string[]>;
  toggle: (host: string, owner: string) => void;
}>()(
  persist(
    (set) => ({
      owners: {},
      toggle: (host, owner) =>
        set((state) => {
          const current = state.owners[host] ?? [];
          return {
            owners: {
              ...state.owners,
              [host]: current.includes(owner)
                ? current.filter((x) => x !== owner)
                : [...current, owner],
            },
          };
        }),
    }),
    { name: "paseo.github-owners", storage: createJSONStorage(() => AsyncStorage) },
  ),
);

function WatchOwner({ serverId, owner }: { serverId: string; owner: string }) {
  const c = useLibraryCopy();
  const stored = useOwners((state) => state.owners[serverId]);
  const toggle = useOwners((state) => state.toggle);
  const watched = stored?.includes(owner);
  const press = useCallback(() => toggle(serverId, owner), [serverId, owner, toggle]);
  if (!/^[\w.-]{1,100}$/.test(owner)) return null;
  return (
    <Button size="sm" variant="outline" disabled={!watched && stored?.length === 5} onPress={press}>
      {watched ? c.unwatch : c.watch}
    </Button>
  );
}

function ItemRow({ item, select }: { item: GithubItem; select: (item: GithubItem) => void }) {
  const c = useLibraryCopy();
  const open = useCallback(() => select(item), [select, item]);
  return (
    <View style={s.card}>
      <View style={s.row}>
        <Text style={s.accent}>
          {item.repo} {item.number ? "#" + item.number : ""}
        </Text>
        <Text style={s.muted}>{item.status}</Text>
      </View>
      <Text selectable style={s.title}>
        {item.title}
      </Text>
      {!!item.labels.length && <Text style={s.muted}>{item.labels.join(" · ")}</Text>}
      <View style={s.row}>
        <Text style={[s.muted, s.fill]}>
          {item.author} {item.updated && new Date(item.updated).toLocaleDateString()}
        </Text>
        {item.kind !== "draft" && (
          <Button onPress={open} size="sm">
            {c.open}
          </Button>
        )}
      </View>
    </View>
  );
}

function Actions({ data, refresh }: { data: Detail; refresh: () => void }) {
  const { item, head } = data;
  const c = useLibraryCopy();
  const { workspace } = usePaneContext();
  const client = useHostRuntimeClient(workspace.serverId);
  const [label, setLabel] = useState("");
  const [method, choose] = useState<"squash" | "merge" | "rebase">("squash");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const mutate = useCallback(
    async (action: Change, title: string) => {
      if (!client || busy) return;
      setBusy(true);
      setError("");
      setMessage("");
      try {
        const confirmed = await confirmDialog({
          title,
          message:
            item.repo +
            " #" +
            item.number +
            "\n" +
            item.title +
            (head ? "\n" + head.slice(0, 12) : ""),
          confirmLabel: title,
          cancelLabel: c.cancel,
          destructive: action.op === "merge",
        });
        if (!confirmed) return;
        await client.githubBoard(action);
        setMessage(c.done);
        refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [busy, c, client, item, head, refresh],
  );
  const change = useCallback(() => {
    const remove = item.labels.includes(label.trim());
    void mutate(
      { op: "label", repo: item.repo, number: item.number, label: label.trim(), remove },
      (remove ? c.remove : c.add) + " · " + label.trim(),
    );
  }, [mutate, item, label, c]);
  const labels = useMemo(
    () => item.labels.map((name) => ({ name, pick: () => setLabel(name) })),
    [item.labels],
  );
  const approve = useCallback(() => {
    if (head) void mutate({ op: "approve", repo: item.repo, number: item.number, head }, c.approve);
  }, [head, item, mutate, c]);
  const merge = useCallback(() => {
    if (head)
      void mutate(
        { op: "merge", repo: item.repo, number: item.number, head, method },
        c.merge + " · " + method,
      );
  }, [head, item, mutate, c, method]);
  const methods = useMemo(
    () => (["squash", "merge", "rebase"] as const).map((value) => ({ label: value, value })),
    [],
  );
  return (
    <View style={s.card}>
      {!!head && item.status === "OPEN" && (
        <>
          <SegmentedControl
            options={methods}
            value={method}
            onValueChange={choose}
            size="sm"
            fill
          />
          <View style={s.row}>
            <Button size="sm" onPress={approve} disabled={busy}>
              {c.approve}
            </Button>
            <Button size="sm" variant="outline" onPress={merge} disabled={busy}>
              {c.merge} · {method}
            </Button>
          </View>
        </>
      )}
      <View style={s.row}>
        {labels.map((l) => (
          <Button key={l.name} size="sm" onPress={l.pick}>
            {l.name}
          </Button>
        ))}
      </View>
      <View style={s.row}>
        <FormTextInput
          style={s.input}
          size="sm"
          placeholder={c.label}
          initialValue={label}
          resetKey={item.labels.includes(label) ? label : ""}
          onChangeText={setLabel}
        />
        <Button size="sm" onPress={change} disabled={busy || !label.trim()}>
          {item.labels.includes(label.trim()) ? c.remove : c.add}
        </Button>
      </View>
      {busy && <Text style={s.muted}>{c.loading}</Text>}
      {!!message && <Text style={s.accent}>{message}</Text>}
      {!!error && (
        <Text style={s.error} selectable>
          {error}
        </Text>
      )}
    </View>
  );
}

function Details({ data, refresh }: { data: Detail; refresh: () => void }) {
  const c = useLibraryCopy();
  const { item } = data;
  const {
    workspace: { serverId, workspaceId },
  } = usePaneContext();
  const cwd = useWorkspaceDirectory(serverId, workspaceId);
  const { status, isLoading } = useCheckoutStatusQuery({ serverId, cwd: cwd ?? "" });
  const repo = status?.remoteUrl ? parseGitHubRemoteUrl(status.remoteUrl)?.repo : undefined;
  const mismatch = !!repo && repo.toLowerCase() !== item.repo.toLowerCase();
  const comments = data.comments.map((comment, index) => ({
    ...comment,
    key: comment.author + "-" + index,
  }));
  const draft = useChatDraft();
  const handoff = useCallback(
    () =>
      draft([c.message, item.repo + " #" + item.number + " · " + item.title, item.url].join("\n")),
    [c, draft, item],
  );
  const external = useCallback(() => void openExternalUrl(item.url), [item.url]);
  return (
    <>
      <Text selectable style={s.accent}>
        {item.repo} #{item.number} · {item.status}
      </Text>
      <Text selectable style={s.title}>
        {item.title}
      </Text>
      <Text style={s.muted}>
        {item.author} · {new Date(item.updated).toLocaleString()}
      </Text>
      {!!data.summary && (
        <Text selectable style={s.text}>
          {data.summary}
        </Text>
      )}
      <View style={s.row}>
        <Button size="sm" variant="default" onPress={handoff} disabled={isLoading || mismatch}>
          {c.draft}
        </Button>
        <Button size="sm" onPress={external}>
          GitHub ↗
        </Button>
      </View>
      <Text style={s.muted}>{mismatch ? c.repoMismatch : c.handoff}</Text>
      {item.kind !== "discussion" && <Actions data={data} refresh={refresh} />}
      <Text style={s.text} selectable>
        {data.body}
      </Text>
      {comments.map((comment) => (
        <View key={comment.key} style={s.card}>
          <Text style={s.accent}>@{comment.author}</Text>
          <Text selectable style={s.text}>
            {comment.body}
          </Text>
        </View>
      ))}
    </>
  );
}

export function GithubBoard() {
  const { workspace } = usePaneContext();
  const { serverId } = workspace;
  const c = useLibraryCopy();
  const [kind, setKind] = useState<Kind>("pr");
  const [owner, setOwner] = useState("");
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState({ owner: "", search: "" });
  const [project, setProject] = useState<GithubItem | null>(null);
  const [item, setItem] = useState<GithubItem | null>(null);
  const [page, setPage] = useState(0);
  const inList = !project && !item;
  const stored = useOwners((state) => state.owners[serverId]);
  const personal = stored?.length && kind !== "project" ? c.watching : c.personal;
  const tabs = useMemo(
    () =>
      (["pr", "issue", "discussion", "project"] as const).map((value) => ({
        value,
        label: c[value],
      })),
    [c],
  );
  const apply = useCallback(() => {
    const value = owner.trim();
    setFilters({ owner: value, search: search.trim() });
    setPage(0);
  }, [owner, search]);
  const owners = useMemo(
    () =>
      ["", ...(stored ?? [])].map((name) => ({
        name,
        pick: () => {
          setOwner(name);
          setFilters({ owner: name, search: search.trim() });
          setPage(0);
        },
      })),
    [stored, search],
  );
  const select = useCallback((entry: GithubItem) => {
    if (entry.kind === "project") setProject(entry);
    else setItem(entry);
  }, []);
  const back = useCallback(() => {
    if (item) setItem(null);
    else setProject(null);
  }, [item]);
  const changeTab = useCallback((k: Kind) => {
    setKind(k);
    setProject(null);
    setItem(null);
    setPage(0);
  }, []);
  const more = useCallback(() => setPage((n) => n + 1), []);
  const query: GithubQuery = useMemo(() => {
    if (item && (item.kind === "pr" || item.kind === "issue" || item.kind === "discussion"))
      return { op: "detail", kind: item.kind, repo: item.repo, number: item.number };
    if (project?.id) return { op: "board", id: project.id };
    if (kind === "project") return { op: "projects", owner: filters.owner || undefined };
    return {
      op: "list",
      kind,
      owner: filters.owner || undefined,
      watched: filters.owner ? undefined : stored,
      search: filters.search,
      page,
    };
  }, [filters, item, kind, project, page, stored]);
  const result = useHostQuery({
    serverId,
    queryKey: ["github-board", serverId, query],
    read: (client, { signal }) => client.githubBoard(query, signal),
    retry: false,
    staleTimeMs: 20000,
    dataShape: "value",
    gcTime: 60000,
  });
  const refresh = useCallback(() => void result.refetch(), [result]);
  const data = result.data;
  return (
    <View style={s.fill}>
      <View style={s.nav}>
        <SegmentedControl
          options={tabs}
          value={kind}
          onValueChange={changeTab}
          size="sm"
          fill="content"
        />
      </View>
      <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
        {inList && (
          <>
            <FormTextInput
              size="sm"
              placeholder={c.owner}
              autoCapitalize="none"
              initialValue={owner}
              resetKey={filters.owner}
              onChangeText={setOwner}
              onSubmitEditing={apply}
            />
            <View style={s.row}>
              {owners.map((o) => (
                <Button
                  variant={o.name === filters.owner ? "secondary" : "ghost"}
                  size="sm"
                  onPress={o.pick}
                  key={o.name}
                >
                  {o.name || personal}
                </Button>
              ))}
            </View>
            <View style={s.row}>
              {kind !== "project" && (
                <FormTextInput
                  style={s.input}
                  size="sm"
                  placeholder={c.search}
                  initialValue={search}
                  onChangeText={setSearch}
                  onSubmitEditing={apply}
                />
              )}
              <Button size="sm" onPress={apply}>
                {c.apply}
              </Button>
              <WatchOwner serverId={serverId} owner={owner.trim()} />
            </View>
            {kind === "project" && <Text style={s.muted}>{c.projectScope}</Text>}
          </>
        )}
        <View style={s.row}>
          {!inList && (
            <Button size="sm" onPress={back}>
              ‹ {c.back}
            </Button>
          )}
          {data?.kind === "list" && (
            <Text style={[s.muted, s.fill]}>
              {project?.title ?? "@" + data.login} · {data.items.length}
            </Text>
          )}
          <Button size="sm" variant="ghost" loading={result.isFetching} onPress={refresh}>
            {c.refresh}
          </Button>
        </View>
        {result.error && (
          <Text style={s.error} selectable>
            {result.error.message}
          </Text>
        )}
        {data?.kind === "list" && (
          <ItemList
            data={data}
            project={!!project}
            select={select}
            more={kind === "project" ? undefined : more}
          />
        )}
        {data?.kind === "detail" && <Details data={data} refresh={refresh} />}
      </ScrollView>
    </View>
  );
}

function ItemList({
  data,
  project,
  select,
  more,
}: {
  data: Extract<GithubResult, { kind: "list" }>;
  project: boolean;
  select: (item: GithubItem) => void;
  more?: () => void;
}) {
  const c = useLibraryCopy();
  const sections = useMemo(() => {
    const groups = new Map<string, GithubItem[]>();

    for (const entry of data.items) {
      const name = project ? entry.status : "";
      const items = groups.get(name) ?? [];
      items.push(entry);
      groups.set(name, items);
    }
    return [...groups];
  }, [data, project]);

  return (
    <>
      {!data.items.length && <Text style={s.muted}>{c.empty}</Text>}
      {sections.map(([status, entries]) => (
        <View key={status} style={s.body}>
          {!!status && (
            <Text style={s.title}>
              {status} · {entries.length}
            </Text>
          )}
          {entries.map((entry) => (
            <ItemRow key={entry.id} item={entry} select={select} />
          ))}
        </View>
      ))}
      {data.more &&
        (!more ? (
          <Text style={s.muted}>{c.truncated}</Text>
        ) : (
          <Button onPress={more}>{c.more}</Button>
        ))}
    </>
  );
}
