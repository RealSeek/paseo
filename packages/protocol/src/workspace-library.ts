import { z } from "zod";

export const documentExtensions = [
  "pdf",
  "docx",
  "pptx",
  "xlsx",
  "csv",
  "tsv",
  "jsonl",
  "ndjson",
  "parquet",
  "heic",
  "heif",
  "tif",
  "tiff",
];
export const mediaExtensions = [
  "mp4",
  "m4v",
  "mov",
  "webm",
  "ogv",
  "mp3",
  "m4a",
  "aac",
  "wav",
  "flac",
  "ogg",
  "opus",
];
export const libraryExtensions = [
  ...documentExtensions,
  ...mediaExtensions,
  "html",
  "htm",
  "svg",
  "jpg",
  "jpeg",
  "gif",
  "png",
  "webp",
  "bmp",
  "avif",
  "md",
  "markdown",
];
const index = z.number().int().nonnegative().max(1_000_000);
export const DocumentQuerySchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("list") }),
  z.object({
    op: z.literal("read"),
    path: z.string().min(1).max(4096),
    page: index,
    sheet: index.optional(),
    password: z.string().max(1024).optional(),
    find: z.string().trim().max(160).optional(),
  }),
]);
export type DocumentQuery = z.infer<typeof DocumentQuerySchema>;
export const DocumentResultSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("list"),
    files: z.array(z.object({ path: z.string(), size: z.number(), modified: z.number() })),
    truncated: z.boolean(),
  }),
  z.object({
    kind: z.literal("page"),
    page: z.number(),
    pages: z.number(),
    text: z.string(),
    images: z.array(z.string()),
    matches: z.array(z.number()).optional(),
  }),
  z.object({
    kind: z.literal("table"),
    page: z.number(),
    pages: z.number(),
    sheets: z.array(z.string()),
    headers: z.array(z.string()),
    rows: z.array(z.array(z.string())),
    total: z.number(),
    truncated: z.boolean(),
  }),
]);
export type DocumentResult = z.infer<typeof DocumentResultSchema>;
const owner = z.string().regex(/^[\w.-]{1,100}$/);
const repo = z
  .string()
  .regex(/^[\w.-]{1,100}\/[\w.-]{1,100}$/)
  .refine((v) => v.split("/").every((s) => s !== "." && s !== ".."));
const item = { repo, number: z.number().int().positive() };
const itemKind = z.enum(["issue", "pr", "discussion"]);
const head = z.string().regex(/^[a-f0-9]{40}$/);
export const GithubQuerySchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("list"),
    kind: itemKind,
    owner: owner.optional(),
    watched: z.array(owner).max(5).optional(),
    search: z.string().trim().max(160).optional(),
    page: index,
  }),
  z.object({ op: z.literal("detail"), kind: itemKind, ...item }),
  z.object({ op: z.literal("projects"), owner: owner.optional() }),
  z.object({ op: z.literal("board"), id: z.string().regex(/^[\w-]{1,120}$/) }),
  z.object({
    op: z.literal("label"),
    ...item,
    label: z.string().trim().min(1).max(100),
    remove: z.boolean(),
  }),
  z.object({ op: z.literal("approve"), ...item, head }),
  z.object({
    op: z.literal("merge"),
    ...item,
    head,
    method: z.enum(["merge", "squash", "rebase"]),
  }),
]);
export type GithubQuery = z.infer<typeof GithubQuerySchema>;
const GithubItemSchema = z.object({
  kind: z.enum(["issue", "pr", "discussion", "project", "draft"]),
  title: z.string(),
  url: z.string(),
  repo: z.string(),
  number: z.number(),
  author: z.string(),
  updated: z.string(),
  labels: z.array(z.string()),
  status: z.string(),
  id: z.string().optional(),
});
export type GithubItem = z.infer<typeof GithubItemSchema>;
export const GithubResultSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("list"),
    login: z.string(),
    items: z.array(GithubItemSchema),
    more: z.boolean(),
  }),
  z.object({
    kind: z.literal("detail"),
    item: GithubItemSchema,
    body: z.string(),
    comments: z.array(z.object({ author: z.string(), body: z.string() })),
    head: z.string().optional(),
    summary: z.string().optional(),
  }),
  z.object({ kind: z.literal("updated") }),
]);
export type GithubResult = z.infer<typeof GithubResultSchema>;
export const PreviewRequestSchema = z.object({
  type: z.literal("workspace.preview.request"),
  requestId: z.string(),
  workspaceId: z.string().min(1),
  query: DocumentQuerySchema,
});
export const PreviewResponseSchema = z.object({
  type: z.literal("workspace.preview.response"),
  payload: z.object({
    requestId: z.string(),
    result: DocumentResultSchema.nullable(),
    error: z.string().nullable(),
  }),
});
export const GithubBoardRequestSchema = z.object({
  type: z.literal("github.board.request"),
  requestId: z.string(),
  query: GithubQuerySchema,
});
export const GithubBoardResponseSchema = z.object({
  type: z.literal("github.board.response"),
  payload: z.object({
    requestId: z.string(),
    result: GithubResultSchema.nullable(),
    error: z.string().nullable(),
  }),
});
