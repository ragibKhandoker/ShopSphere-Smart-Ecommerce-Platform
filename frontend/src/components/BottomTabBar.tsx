import React, {useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {colors} from '../theme/colors';

const TABS = [
  {id: 'home', label: 'Home', icon: '🏠'},
  {id: 'categories', label: 'Categories', icon: '🗂️'},
  {id: 'wishlist', label: 'Wishlist', icon: '❤️'},
  {id: 'cart', label: 'Cart', icon: '🛒'},
  {id: 'account', label: 'Account', icon: '👤'},
];

export default function BottomTabBar({cartCount}: {cartCount: number}) {
  const [active, setActive] = useState('home');
  // Keep the tabs above the phone's gesture bar / navigation buttons.
  const {bottom} = useSafeAreaInsets();

  return (
    <View style={[styles.bar, {paddingBottom: bottom + 10}]}>
      {TABS.map(tab => {
        const isActive = tab.id === active;
        return (
          <Pressable
            key={tab.id}
            style={styles.tab}
            onPress={() => setActive(tab.id)}>
            <View style={[styles.iconWrap, isActive && styles.iconWrapActive]}>
              <Text style={[styles.icon, !isActive && styles.iconInactive]}>
                {tab.icon}
              </Text>
              {tab.id === 'cart' && cartCount > 0 && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{cartCount}</Text>
                </View>
              )}
            </View>
            <Text style={[styles.label, isActive && styles.labelActive]}>
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    elevation: 12,
  },
  tab: {flex: 1, alignItems: 'center'},
  iconWrap: {
    width: 44,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconWrapActive: {backgroundColor: colors.primarySoft},
  icon: {fontSize: 18},
  iconInactive: {opacity: 0.55},
  badge: {
    position: 'absolute',
    top: -2,
    right: 2,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 3,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {color: colors.white, fontSize: 9, fontWeight: '700'},
  label: {fontSize: 11, color: colors.textMuted, marginTop: 2},
  labelActive: {color: colors.primary, fontWeight: '700'},
});
