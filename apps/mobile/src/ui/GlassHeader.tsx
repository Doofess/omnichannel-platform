import { StyleSheet } from 'react-native';
import { GlassSurface } from './GlassSurface';

/** `headerBackground` for stacks that use `headerTransparent: true`. */
export const GlassHeader = () => <GlassSurface style={StyleSheet.absoluteFill} />;
