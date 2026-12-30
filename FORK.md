# RealSeek/paseo

**Sync upstream** checks `getpaseo/paseo` twice daily at 08:17 and 20:17 UTC, on manual dispatch, and when its workflow changes on `main`. It merges application changes and keeps this fork's `.github/workflows`. Review upstream workflow changes separately when the build process changes.

On a conflict, the job summary lists the files and the fork stays on its last commit. Merge upstream locally, keep the fork's release source and DSH integration, resolve the conflicts, and push to `main`.

**Publish Windows** runs on pushes to `main` and successful syncs. It skips the last published commit. Use a manual run to retry a failed build. Install a fork installer once to switch to this fork's Windows update feed.

**DSH Desktop** reads the desktop profile's plugins and model settings through a generated `paseo-desktop-acp` profile. DSH NEXT owns its UI and settings panels. Reload an idle agent to pick up changes and refresh the catalog after adding models. Existing conversations created by `deepseek-harness-native` still use that plugin.
