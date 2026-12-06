import React, {useState} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {Category} from '../data/products';
import {colors} from '../theme/colors';

export default function CategoryList({categories}: {categories: Category[]}) {
  const [selected, setSelected] = useState<string | null>(null);

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.list}>
      {categories.map(c => {
        const active = c.id === selected;
        return (
          <Pressable
            key={c.id}
            style={styles.item}
            onPress={() => setSelected(active ? null : c.id)}>
            <View
              style={[
                styles.iconBox,
                {backgroundColor: c.tint},
                active && styles.iconBoxActive,
              ]}>
              <Text style={styles.icon}>{c.icon}</Text>
            </View>
            <Text style={[styles.label, active && styles.labelActive]}>
              {c.name}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  list: {paddingHorizontal: 16, gap: 14},
  item: {alignItems: 'center', width: 64},
  iconBox: {
    width: 60,
    height: 60,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  iconBoxActive: {borderColor: colors.primary},
  icon: {fontSize: 26},
  label: {
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 6,
    fontWeight: '500',
  },
  labelActive: {color: colors.primary, fontWeight: '700'},
});
