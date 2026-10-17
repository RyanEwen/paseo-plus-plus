import type { ReactNode } from "react";
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { CONTROL_HEIGHTS } from "@/components/ui/control-geometry";

/** Reserve a trailing disclosure column so the preview never paints underneath it.
 * The transparent action parent preserves a full native touch target without adding a row.
 */
export function UserMessagePreviewContent({
  children,
  action,
}: {
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <View style={styles.row}>
      <View style={styles.text}>{children}</View>
      {action ? <View style={styles.action} pointerEvents="box-none">{action}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  text: { flex: 1, minWidth: 0 },
  action: { height: CONTROL_HEIGHTS.field, justifyContent: "center" },
}));
