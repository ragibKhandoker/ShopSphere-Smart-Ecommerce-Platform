import React from 'react';
import {Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {colors} from '../theme/colors';

type Props = {
  cartCount: number;
};

export default function HomeHeader({cartCount}: Props) {
  // The app draws edge-to-edge, so the purple header also fills the status bar area.
  const {top} = useSafeAreaInsets();

  return (
    <View style={[styles.container, {paddingTop: top + 12}]}>
      <View style={styles.topRow}>
        <View>
          <Text style={styles.greeting}>Deliver to</Text>
          <Text style={styles.location}>📍 Dhaka, Bangladesh ▾</Text>
        </View>
        <View style={styles.actions}>
          <Pressable style={styles.iconButton} hitSlop={6}>
            <Text style={styles.icon}>🔔</Text>
            <View style={styles.dot} />
          </Pressable>
          <Pressable style={styles.iconButton} hitSlop={6}>
            <Text style={styles.icon}>🛒</Text>
            {cartCount > 0 && (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>
                  {cartCount > 99 ? '99+' : cartCount}
                </Text>
              </View>
            )}
          </Pressable>
        </View>
      </View>

      <Text style={styles.brand}>
        Shop<Text style={styles.brandAccent}>Sphere</Text>
      </Text>

      <View style={styles.searchRow}>
        <View style={styles.search}>
          <Text style={styles.searchIcon}>🔍</Text>
          <TextInput
            placeholder="Search products, brands..."
            placeholderTextColor={colors.textLight}
            style={styles.searchInput}
          />
        </View>
        <Pressable style={styles.filterButton}>
          <Text style={styles.filterIcon}>⚙</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.primary,
    paddingHorizontal: 16,
    paddingBottom: 20,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  greeting: {color: '#C9BEFF', fontSize: 12},
  location: {color: colors.white, fontSize: 14, fontWeight: '600', marginTop: 2},
  actions: {flexDirection: 'row', gap: 10},
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: {fontSize: 18},
  dot: {
    position: 'absolute',
    top: 9,
    right: 10,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.accent,
    borderWidth: 1.5,
    borderColor: colors.primary,
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 20,
    height: 20,
    paddingHorizontal: 4,
    borderRadius: 10,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.primary,
  },
  badgeText: {color: colors.white, fontSize: 10, fontWeight: '700'},
  brand: {
    color: colors.white,
    fontSize: 26,
    fontWeight: '800',
    marginTop: 14,
    letterSpacing: 0.3,
  },
  brandAccent: {color: '#FFD3C2'},
  searchRow: {flexDirection: 'row', marginTop: 14, gap: 10},
  search: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.white,
    borderRadius: 14,
    paddingHorizontal: 12,
    height: 48,
  },
  searchIcon: {fontSize: 16, marginRight: 8},
  searchInput: {flex: 1, fontSize: 14, color: colors.text, paddingVertical: 0},
  filterButton: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterIcon: {fontSize: 20, color: colors.white},
});
