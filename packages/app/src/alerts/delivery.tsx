import type { AlertPayload, Attention } from "./model";
import { sendOsNotification } from "@/utils/os-notifications";

// Native clients use remote push. GPUI keeps its existing OS notification path.
export function includeFocusedChat() {
  return false;
}
export function deliverAttention(payload: AlertPayload, _event: Attention) {
  return sendOsNotification(payload);
}
export function AlertViewport() {
  return null;
}
