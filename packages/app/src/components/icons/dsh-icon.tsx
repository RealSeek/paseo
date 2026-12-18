import Svg, { Path } from "react-native-svg";
import type { ProviderIconProps } from "@/components/provider-icons";

export function DshIcon({ size, color }: ProviderIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
      <Path fillRule="evenodd" d="M3 2h8a10 10 0 0 1 0 20H3V2zm4 4v12h4a6 6 0 1 0 0-12H7z" />
      <Path d="m9 8 5 4-5 4v-2.8l1.6-1.2L9 10.8z" />
    </Svg>
  );
}
