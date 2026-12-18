import { readFileSync } from "node:fs";
import { isMainModule } from "./is-main-module.mjs";
import { compareReleaseVersions, parseReleaseVersion } from "./release-version-utils.mjs";

// A fork can ship multiple times while upstream's package version stays put.
export function windowsVersion(source, previousTag) {
  const base = parseReleaseVersion(source).baseVersion;
  if (!previousTag) return base;
  const previous = parseReleaseVersion(previousTag.replace(/^v/, ""));
  if (compareReleaseVersions(base, previous.baseVersion) > 0) return base;
  // Expo reserves three decimal digits for the patch even on desktop exports.
  return previous.patch === 999
    ? `${previous.major}.${previous.minor + 1}.0`
    : `${previous.major}.${previous.minor}.${previous.patch + 1}`;
}

if (isMainModule(import.meta.url)) {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  console.log(windowsVersion(pkg.version, process.argv[2]));
}
