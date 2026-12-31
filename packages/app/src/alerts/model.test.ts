import { expect, test } from "vitest";
import { alertPlan, defaults, eventKind, type AlertOptions } from "./model";

test("separates questions and plans and applies project rules before provider preferences", () => {
  const options: AlertOptions = {
    ...defaults,
    enabled: true,
    subagents: false,
    rules: [
      { kind: "provider", value: "pi", sound: "off" },
      { kind: "project", value: "E:\\Code\\UI", sound: "silent" },
    ],
  };
  const event = {
    provider: "pi",
    cwd: "E:/Code/UI/src",
    kind: eventKind("permission", "question"),
  };
  expect(event.kind).toBe("question");
  expect(eventKind("permission", "plan")).toBe("plan");
  expect(eventKind("finished", "plan")).toBe("finished");
  expect(alertPlan(options, event)).toEqual({ visual: true, sound: null });
  expect(alertPlan(options, { ...event, cwd: "E:/Code/UI-old" })).toBeNull();
  expect(alertPlan(options, { ...event, subagent: true })).toBeNull();
  expect(alertPlan({ ...options, mode: "mute" }, event)).toBeNull();
  expect(alertPlan({ ...options, mode: "sound" }, { kind: "terminalInput" })).toEqual({
    visual: false,
    sound: "bell",
  });
});
