import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { AgriColors } from '@/constants/agrio-design';

export function CloudDecoration({ style }: { style?: StyleProp<ViewStyle> }) {
  return (
    <View pointerEvents="none" style={[styles.cloud, style]}>
      <View style={[styles.puff, styles.leftPuff]} />
      <View style={[styles.puff, styles.centerPuff]} />
      <View style={[styles.puff, styles.rightPuff]} />
      <View style={styles.base} />
    </View>
  );
}

const styles = StyleSheet.create({
  cloud: {
    position: 'absolute',
    width: 106,
    height: 44,
    opacity: 0.62,
  },
  puff: {
    position: 'absolute',
    backgroundColor: AgriColors.paper,
    shadowColor: AgriColors.paper,
    shadowOpacity: 0.55,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 0 },
    elevation: 2,
  },
  leftPuff: {
    left: 17,
    bottom: 10,
    width: 30,
    height: 28,
    borderRadius: 16,
  },
  centerPuff: {
    left: 36,
    bottom: 7,
    width: 40,
    height: 37,
    borderRadius: 22,
  },
  rightPuff: {
    right: 12,
    bottom: 9,
    width: 30,
    height: 29,
    borderRadius: 16,
  },
  base: {
    position: 'absolute',
    left: 4,
    right: 4,
    bottom: 3,
    height: 21,
    borderRadius: 12,
    backgroundColor: AgriColors.paper,
    shadowColor: AgriColors.paper,
    shadowOpacity: 0.45,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 0 },
    elevation: 1,
  },
});
