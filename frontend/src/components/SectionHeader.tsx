import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {colors} from '../theme/colors';

type Props = {
  title: string;
  action?: string;
  right?: React.ReactNode;
};

export default function SectionHeader({title, action = 'See all', right}: Props) {
  return (
    <View style={styles.row}>
      <View style={styles.left}>
        <Text style={styles.title}>{title}</Text>
        {right}
      </View>
      <Pressable hitSlop={8}>
        <Text style={styles.action}>{action}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    marginTop: 24,
    marginBottom: 12,
  },
  left: {flexDirection: 'row', alignItems: 'center', gap: 10},
  title: {fontSize: 18, fontWeight: '800', color: colors.text},
  action: {fontSize: 13, fontWeight: '600', color: colors.primary},
});
