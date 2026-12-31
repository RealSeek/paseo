import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const modes = ["auto", "team", "review", "manual"] as const;
export type Mode = (typeof modes)[number];
export const modeKey = "paseo-team.mode";
export const modeSchema = z.enum(modes);

export const collaboration = defineSettings({
  id: "collaboration",
  scope: "host",
  version: 1,
  schema: z.object({ mode: modeSchema.default("auto") }),
});
