import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { promisify } from "node:util";
import type { GithubItem, GithubQuery, GithubResult } from "@getpaseo/protocol/workspace-library";
import { createForgeCliPathResolver } from "./forge-cli-command.js";

const findGh = createForgeCliPathResolver("gh");
const run = promisify(execFile);
async function gh(args: string[]): Promise<string> {
  const binary = await findGh();
  if (!binary)
    throw new Error("GitHub CLI (gh) is missing on this host. Install gh and run gh auth login.");
  try {
    const { stdout } = await run(binary, ["api", "--hostname", "github.com", ...args], {
      cwd: homedir(),
      windowsHide: true,
      timeout: 25000,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" },
    });
    return stdout.trim();
  } catch (error) {
    const message = (error as { stderr?: string }).stderr?.trim();
    throw new Error(
      message?.slice(0, 1000) || "GitHub CLI request failed. Check gh auth status on this host.",
      { cause: error },
    );
  }
}

interface Post {
  __typename: string;
  id: string;
  title: string;
  url: string;
  number: number;
  author?: { login: string } | null;
  updatedAt: string;
  repository?: { nameWithOwner: string };
  state?: string;
  closed?: boolean;
  isDraft?: boolean;
  body?: string;
  headRefOid?: string;
  baseRefName?: string;
  headRefName?: string;
  reviewDecision?: string;
  mergeable?: string;
  commits?: { nodes: { commit: { statusCheckRollup?: { state: string } | null } }[] };
  labels?: { nodes: { name: string }[] };
  comments?: { nodes: { author?: { login: string } | null; body: string }[] };
}
interface Board {
  items: {
    nodes: { content: Post | null; fieldValueByName: { name?: string } | null }[];
    pageInfo: { hasNextPage: boolean };
  };
}
function item(node: Post, status?: string): GithubItem {
  const kinds: Record<string, GithubItem["kind"]> = {
    PullRequest: "pr",
    Issue: "issue",
    Discussion: "discussion",
    ProjectV2: "project",
  };
  const kind = kinds[node.__typename] ?? "draft";
  return {
    kind,
    id: node.id,
    title: node.title,
    url: node.url ?? "",
    repo: node.repository?.nameWithOwner ?? "",
    number: node.number ?? 0,
    author: node.author?.login ?? "",
    updated: node.updatedAt ?? "",
    labels: node.labels?.nodes.map((l) => l.name) ?? [],
    status: status ?? (node.isDraft ? "DRAFT" : (node.state ?? (node.closed ? "CLOSED" : "OPEN"))),
  };
}
const common = "__typename id title number url updatedAt author{login} repository{nameWithOwner}";
const issueFields = common + " state labels(first:30){nodes{name}}";
const pullFields = issueFields + " isDraft reviewDecision";
const detailFields = "body comments(last:40){nodes{author{login} body}}";
const pullDetails =
  "headRefOid headRefName baseRefName mergeable commits(last:1){nodes{commit{statusCheckRollup{state}}}}";
const projectFields = "__typename id number title url updatedAt closed";
type FetchGh = (args: string[]) => Promise<string>;

async function readBoard(
  q: Extract<GithubQuery, { op: "list" | "detail" | "projects" | "board" }>,
  fetch: FetchGh,
): Promise<GithubResult> {
  const graph = async <T>(query: string, variables: Record<string, string> = {}) => {
    const raw = await fetch([
      "graphql",
      "-f",
      "query=" + query,
      ...Object.entries(variables).flatMap(([k, v]) => ["-f", k + "=" + v]),
    ]);
    const response = JSON.parse(raw) as { data: T; errors?: { message: string }[] };
    if (response.errors?.length) throw new Error(response.errors[0].message);
    return response.data;
  };
  if (q.op === "detail") return readItem(q, graph);
  if (q.op === "projects") {
    const connection =
      "projectsV2(first:50,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{" +
      projectFields +
      "} pageInfo{hasNextPage}}";
    const source = q.owner
      ? "query($owner:String!){viewer{login} target:repositoryOwner(login:$owner){...on User{" +
        connection +
        "} ...on Organization{" +
        connection +
        "}}}"
      : "{viewer{login} target:viewer{" + connection + "}}";
    const data = await graph<{
      viewer: { login: string };
      target: { projectsV2: { nodes: Post[]; pageInfo: { hasNextPage: boolean } } };
    }>(source, q.owner ? { owner: q.owner } : {});
    return {
      kind: "list",
      login: data.viewer.login,
      items: data.target.projectsV2.nodes.map((n) => item(n)),
      more: data.target.projectsV2.pageInfo.hasNextPage,
    };
  }
  if (q.op === "board") {
    const data = await graph<{ viewer: { login: string }; node: Board | null }>(
      'query($id:ID!){viewer{login} node(id:$id){... on ProjectV2{items(first:100){pageInfo{hasNextPage} nodes{fieldValueByName(name:"Status"){... on ProjectV2ItemFieldSingleSelectValue{name}} content{...on Issue{' +
        issueFields +
        "} ...on PullRequest{" +
        pullFields +
        "} ...on DraftIssue{__typename id title}}}}}}}",
      { id: q.id },
    );
    if (!data.node) throw new Error("Project unavailable. Check read:project access.");
    const items = data.node.items.nodes.flatMap((row) =>
      row.content?.title ? [item(row.content, row.fieldValueByName?.name ?? "—")] : [],
    );
    return {
      kind: "list",
      login: data.viewer.login,
      items,
      more: data.node.items.pageInfo.hasNextPage,
    };
  }
  const login = await fetch(["user", "--jq", ".login"]);
  const discussion = q.kind === "discussion";
  const fields = {
    discussion: "... on Discussion{" + common + "}",
    issue: "... on Issue{" + issueFields + "}",
    pr: "... on PullRequest{" + pullFields + "}",
  }[q.kind];
  const personal = discussion
    ? ["author:" + login]
    : ["involves:" + login, ...(q.kind === "pr" ? ["review-requested:" + login] : [])];
  const scope = q.owner
    ? ["user:" + q.owner]
    : [...personal, ...(q.watched ?? []).map((owner) => "user:" + owner)];
  const page = Math.min(3, q.page);
  const limit = Math.min(100, 30 * (page + 1));
  const search = scope
    .map(
      (_, i) =>
        "s" +
        i +
        ":search(type:" +
        (discussion ? "DISCUSSION" : "ISSUE") +
        ",query:$q" +
        i +
        ",first:" +
        limit +
        "){nodes{" +
        fields +
        "} pageInfo{hasNextPage}}",
    )
    .join(" ");
  const vars = Object.fromEntries(
    scope.map((key, i) => [
      "q" + i,
      [
        key,
        discussion ? "" : "is:" + q.kind + " is:open archived:false",
        q.search,
        "sort:updated-desc",
      ]
        .filter(Boolean)
        .join(" "),
    ]),
  );
  const data = await graph<Record<string, { nodes: Post[]; pageInfo: { hasNextPage: boolean } }>>(
    "query(" + scope.map((_, i) => "$q" + i + ":String!").join(",") + "){" + search + "}",
    vars,
  );
  const all = Object.values(data);
  const nodes = new Map(
    all.flatMap((c) => c.nodes.filter((n) => n?.title).map((n) => [n.id, n] as const)),
  );
  return {
    kind: "list",
    login,
    items: [...nodes.values()]
      .map((n) => item(n))
      .sort((a, b) => b.updated.localeCompare(a.updated)),
    more: limit < 100 && all.some((c) => c.pageInfo.hasNextPage),
  };
}

export async function githubBoard(query: GithubQuery, fetch: FetchGh = gh): Promise<GithubResult> {
  if (
    query.op === "list" ||
    query.op === "detail" ||
    query.op === "projects" ||
    query.op === "board"
  )
    return readBoard(query, fetch);
  const repo = "repos/" + query.repo;
  const pr = repo + "/pulls/" + query.number;
  if (query.op === "label") {
    const path = repo + "/issues/" + query.number + "/labels";
    await fetch(
      query.remove
        ? [path + "/" + encodeURIComponent(query.label), "-X", "DELETE"]
        : [path, "-X", "POST", "-f", "labels[]=" + query.label],
    );
  } else if (query.op === "approve") {
    await fetch([
      pr + "/reviews",
      "-X",
      "POST",
      "-f",
      "event=APPROVE",
      "-f",
      "commit_id=" + query.head,
    ]);
  } else {
    const response = JSON.parse(
      await fetch([
        pr + "/merge",
        "-X",
        "PUT",
        "-f",
        "merge_method=" + query.method,
        "-f",
        "sha=" + query.head,
      ]),
    ) as { merged: boolean; message: string };
    if (!response.merged) throw new Error(response.message);
  }
  return { kind: "updated" };
}

async function readItem(
  q: Extract<GithubQuery, { op: "detail" }>,
  graph: <T>(query: string, variables: Record<string, string>) => Promise<T>,
): Promise<GithubResult> {
  const [owner, repo] = q.repo.split("/");
  const field = { pr: "pullRequest", issue: "issue", discussion: "discussion" }[q.kind];
  const fields = { pr: pullFields + " " + pullDetails, issue: issueFields, discussion: common }[
    q.kind
  ];
  const data = await graph<{ repository: { entry: Post | null } | null }>(
    "query($owner:String!,$repo:String!){repository(owner:$owner,name:$repo){entry:" +
      field +
      "(number:" +
      q.number +
      "){" +
      fields +
      " " +
      detailFields +
      "}}}",
    { owner, repo },
  );
  const post = data.repository?.entry;
  if (!post) throw new Error("GitHub item not found");
  return {
    kind: "detail",
    item: item(post),
    head: post.headRefOid,
    body: post.body ?? "",
    comments: (post.comments?.nodes ?? []).map((c) => ({
      author: c.author?.login ?? "",
      body: c.body.slice(0, 12000),
    })),
    summary: post.headRefOid
      ? [
          post.headRefName + " → " + post.baseRefName,
          post.reviewDecision,
          post.mergeable,
          post.commits?.nodes[0]?.commit.statusCheckRollup?.state,
        ]
          .filter(Boolean)
          .join(" · ")
      : undefined,
  };
}
