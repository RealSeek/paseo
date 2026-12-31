import type { CSSProperties } from "react";
const style: CSSProperties = {
  width: "100%",
  height: "100%",
  objectFit: "contain",
  minHeight: 0,
  background: "#101114",
};
export function MediaPlayer({ url, audio }: { url: string; audio: boolean }) {
  const Player = audio ? "audio" : "video";
  return <Player controls playsInline preload="metadata" src={url} style={style} />;
}
