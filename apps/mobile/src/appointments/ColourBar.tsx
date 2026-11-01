import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

/** The 4 dp bar on the leading edge of an appointment block: solid for a live one, dashed and neutral when cancelled. */
export function ColourBar({
  color,
  cancelled,
  testID,
  style,
}: {
  color: string;
  cancelled: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      testID={testID}
      style={[
        styles.bar,
        cancelled ? { borderColor: color, borderStyle: 'dashed', borderWidth: 2 } : { backgroundColor: color },
        style,
      ]}
    />
  );
}

const styles = StyleSheet.create({ bar: { width: 4 } });
