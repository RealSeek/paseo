import { useMemo } from "react";
import { WebView } from "react-native-webview";
export function MediaPlayer({ url }: { url: string; audio: boolean }) {
  const source = useMemo(() => ({ uri: url }), [url]);
  return (
    <WebView
      source={source}
      allowsInlineMediaPlayback
      javaScriptEnabled={false}
      mediaPlaybackRequiresUserAction
    />
  );
}
