import { expect, test } from "vitest";
import { githubBoard } from "./github-board.js";

test("GitHub inbox deduplicates review and involvement results and binds writes to the displayed head", async () => {
  const post = {
    __typename: "PullRequest",
    id: "PR_1",
    number: 42,
    title: "Fix settings",
    repository: { nameWithOwner: "owner/repo" },
    url: "https://github.com/owner/repo/pull/42",
    state: "OPEN",
    headRefOid: "f".repeat(40),
  };
  const page = { nodes: [post], pageInfo: { hasNextPage: false } };
  const calls: string[][] = [];
  const gh = async (args: string[]) => {
    calls.push(args);
    if (args[0] === "user") return "owner";
    if (args[0] === "graphql")
      return JSON.stringify({
        data: args[2].includes("repository(owner:")
          ? { repository: { entry: post } }
          : { s0: page, s1: page, s2: page },
      });
    return JSON.stringify({ merged: true });
  };
  expect(
    await githubBoard({ op: "list", kind: "pr", page: 0, watched: ["watched-org"] }, gh),
  ).toMatchObject({
    items: [{ repo: "owner/repo", number: 42 }],
  });
  expect(calls[1]).toContain("q2=user:watched-org is:pr is:open archived:false sort:updated-desc");
  const item = { repo: "owner/repo", number: 42 };
  const detail = await githubBoard({ op: "detail", kind: "pr", ...item }, gh);
  expect(detail).toMatchObject({ head: post.headRefOid });
  const head = post.headRefOid;
  await githubBoard({ op: "approve", ...item, head }, gh);
  await githubBoard({ op: "merge", ...item, head, method: "squash" }, gh);
  await githubBoard({ op: "label", ...item, remove: true, label: "needs review" }, gh);
  expect(calls.slice(-3)).toEqual([
    [
      "repos/owner/repo/pulls/42/reviews",
      "-X",
      "POST",
      "-f",
      "event=APPROVE",
      "-f",
      "commit_id=" + head,
    ],
    [
      "repos/owner/repo/pulls/42/merge",
      "-X",
      "PUT",
      "-f",
      "merge_method=squash",
      "-f",
      "sha=" + head,
    ],
    ["repos/owner/repo/issues/42/labels/needs%20review", "-X", "DELETE"],
  ]);
});
