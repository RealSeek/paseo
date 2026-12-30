import type { AppReleaseChannel } from "./app-update-types.js";

const REPOSITORY = { owner: "RealSeek", repo: "paseo" } as const;

/**
 * Configures an electron-updater instance for `releaseChannel`.
 *
 * Stable reads the latest GitHub release (`allowPrerelease = false`), which
 * never includes prereleases. Nightly reads per-Nightly `v*-nightly.*` GitHub
 * prereleases (`allowPrerelease = true`, `channel = "nightly"`). Neither allows
 * a downgrade, so switching from Nightly to Stable keeps the installed build
 * until a newer Stable ships.
 *
 * Applies properties in the required order: setting `channel` enables
 * downgrades inside electron-updater, so `allowDowngrade = false` must follow.
 */
export function configureAppUpdateFeed(
  updater: {
    setFeedURL(options: { provider: "github"; owner: string; repo: string }): void;
    allowPrerelease: boolean;
    channel: string | null;
    allowDowngrade: boolean;
  },
  releaseChannel: AppReleaseChannel,
  platform: NodeJS.Platform = process.platform,
): void {
  // Windows publishes one feed. Keep installs with a saved Nightly preference updating.
  const isNightly = platform !== "win32" && releaseChannel === "nightly";
  updater.setFeedURL({ provider: "github", ...REPOSITORY });
  updater.allowPrerelease = isNightly;
  // Setting the channel allows downgrades, so turn them off afterwards.
  updater.channel = isNightly ? "nightly" : "latest";
  updater.allowDowngrade = false;
}
