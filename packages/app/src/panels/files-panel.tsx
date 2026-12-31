import { Text, View } from "react-native";
import Files from "lucide-react-native/icons/files";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useCallback, useMemo, useState } from "react";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useHostFeature } from "@/runtime/host-features";
import { Documents } from "@/workspace-library/library";
import { GithubBoard } from "@/workspace-library/github";
import { useLibraryCopy, styles as libraryStyles } from "@/workspace-library/common";
import { useTranslation } from "react-i18next";
import invariant from "tiny-invariant";
import { FileExplorerPane } from "@/components/file-explorer-pane";
import { usePaneContext, usePaneTarget } from "@/panels/pane-context";
import { definePanel, type PanelPresentation } from "@/panels/panel-registry";
import { useAddFileToChat } from "@/panels/use-add-file-to-chat";
import { useWorkspaceDirectory } from "@/stores/session-store-hooks";

const ThemedFiles = withUnistyles(Files);
const filesPanelPresentation = {
  label: (t) => t("panels.files.label"),
  subtitle: (t) => t("panels.files.subtitle"),
  tooltip: (t) => t("panels.files.tooltip"),
  icon: ThemedFiles,
} satisfies PanelPresentation;

function FilesPanel() {
  const { t } = useTranslation();
  const { workspace, commands } = usePaneContext();
  const { openPreferredTarget, openTargetToSide } = commands;
  const target = usePaneTarget();
  const { serverId, workspaceId } = workspace;
  const enabled = useHostFeature(serverId, "workspaceLibrary");
  const copy = useLibraryCopy();
  const [section, changeSection] = useState<"files" | "documents" | "github">("files");
  const options = useMemo(
    () => [
      { value: "files" as const, label: copy.files },
      { value: "documents" as const, label: copy.documents },
      { value: "github" as const, label: "GitHub" },
    ],
    [copy],
  );
  const workspaceRoot = useWorkspaceDirectory(serverId, workspaceId);
  const { addFile, canAddToChat } = useAddFileToChat(workspace);
  invariant(target.kind === "files", "FilesPanel requires files target");
  const onOpenFile = useCallback(
    (path: string) => openPreferredTarget({ kind: "file", path }, "explorerFiles"),
    [openPreferredTarget],
  );
  const onOpenFileToSide = useCallback(
    (path: string) => openTargetToSide?.({ kind: "file", path }),
    [openTargetToSide],
  );
  if (!workspaceRoot) {
    return (
      <View style={styles.centerState}>
        <Text>{t("panels.file.directoryMissing")}</Text>
      </View>
    );
  }
  return (
    <View style={libraryStyles.fill}>
      {enabled && (
        <View style={libraryStyles.nav}>
          <SegmentedControl
            size="sm"
            fill
            options={options}
            value={section}
            onValueChange={changeSection}
          />
        </View>
      )}
      {enabled && section === "documents" && <Documents key={workspace.key} onOpen={onOpenFile} />}
      {enabled && section === "github" && <GithubBoard key={workspace.key} />}
      {(!enabled || section === "files") && (
        <FileExplorerPane
          workspace={workspace}
          workspaceRoot={workspaceRoot}
          onOpenFile={onOpenFile}
          onOpenFileToSide={openTargetToSide ? onOpenFileToSide : undefined}
          onAddToChat={canAddToChat ? addFile : undefined}
        />
      )}
    </View>
  );
}

export const filesPanelRegistration = definePanel("files", {
  component: FilesPanel,
  presentation: filesPanelPresentation,
});

const styles = StyleSheet.create((theme) => ({
  centerState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: theme.spacing[4],
  },
}));
