import { StyleSheet } from 'react-native';

type Node = { type: unknown; props: { style?: unknown }; parent: Node | null };

/**
 * The colour a text node renders with: its own, or the nearest enclosing host Text's. A bare RN Text without one falls
 * back to the platform default (black), which disappears on the dark theme.
 */
export function inheritedColor(node: Node): string | undefined {
  for (let n: Node | null = node; n; n = n.parent) {
    if (n.type === 'Text') {
      const color = (StyleSheet.flatten(n.props.style as never) as { color?: string } | undefined)?.color;
      if (color) return color;
    } else if (typeof n.type === 'string') {
      return undefined;
    }
  }
  return undefined;
}
