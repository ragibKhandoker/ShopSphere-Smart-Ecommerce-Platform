import React, {useCallback, useState} from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  ToastAndroid,
  Platform,
  useWindowDimensions,
  View,
} from 'react-native';
import BannerCarousel from '../components/BannerCarousel';
import BottomTabBar from '../components/BottomTabBar';
import CategoryList from '../components/CategoryList';
import FlashSaleTimer from '../components/FlashSaleTimer';
import HomeHeader from '../components/HomeHeader';
import ProductCard from '../components/ProductCard';
import SectionHeader from '../components/SectionHeader';
import {
  banners,
  categories,
  flashSaleProducts,
  popularProducts,
} from '../data/products';
import {colors} from '../theme/colors';

const PERKS = [
  {icon: '🚚', title: 'Free Delivery', sub: 'Orders over ৳999'},
  {icon: '↩️', title: '7-Day Return', sub: 'Easy & hassle-free'},
  {icon: '🔒', title: 'Secure Pay', sub: 'bKash, Nagad, Card'},
];

export default function HomeScreen() {
  const {width} = useWindowDimensions();
  const gridCardWidth = (width - 16 * 2 - 12) / 2;
  const flashCardWidth = Math.min(160, width * 0.42);

  const [cartCount, setCartCount] = useState(0);
  const [liked, setLiked] = useState<Set<string>>(new Set());

  const toggleLike = useCallback((id: string) => {
    setLiked(prev => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const addToCart = useCallback(() => {
    setCartCount(c => c + 1);
    if (Platform.OS === 'android') {
      ToastAndroid.show('Added to cart', ToastAndroid.SHORT);
    }
  }, []);

  return (
    <View style={styles.screen}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.content}>
        <HomeHeader cartCount={cartCount} />

        <BannerCarousel banners={banners} />

        <SectionHeader title="Categories" />
        <CategoryList categories={categories} />

        <SectionHeader
          title="⚡ Flash Sale"
          action="View all"
          right={<FlashSaleTimer />}
        />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.flashList}>
          {flashSaleProducts.map(p => (
            <ProductCard
              key={p.id}
              product={p}
              width={flashCardWidth}
              liked={liked.has(p.id)}
              onToggleLike={toggleLike}
              onAddToCart={addToCart}
            />
          ))}
        </ScrollView>

        <View style={styles.perks}>
          {PERKS.map(perk => (
            <View key={perk.title} style={styles.perk}>
              <Text style={styles.perkIcon}>{perk.icon}</Text>
              <Text style={styles.perkTitle}>{perk.title}</Text>
              <Text style={styles.perkSub}>{perk.sub}</Text>
            </View>
          ))}
        </View>

        <View style={styles.promo}>
          <View style={styles.promoText}>
            <Text style={styles.promoTitle}>Get ৳500 Off</Text>
            <Text style={styles.promoSub}>
              On your first order. Use code{' '}
              <Text style={styles.promoCode}>SPHERE500</Text>
            </Text>
          </View>
          <Pressable style={styles.promoButton}>
            <Text style={styles.promoButtonText}>Claim</Text>
          </Pressable>
        </View>

        <SectionHeader title="Popular Products" />
        <View style={styles.grid}>
          {popularProducts.map(p => (
            <ProductCard
              key={p.id}
              product={p}
              width={gridCardWidth}
              liked={liked.has(p.id)}
              onToggleLike={toggleLike}
              onAddToCart={addToCart}
            />
          ))}
        </View>
      </ScrollView>

      <BottomTabBar cartCount={cartCount} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: colors.background},
  content: {paddingBottom: 24},
  flashList: {paddingHorizontal: 16, gap: 12, paddingBottom: 4},
  perks: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 24,
    backgroundColor: colors.surface,
    borderRadius: 16,
    paddingVertical: 14,
    elevation: 1,
  },
  perk: {flex: 1, alignItems: 'center', paddingHorizontal: 4},
  perkIcon: {fontSize: 22},
  perkTitle: {fontSize: 12, fontWeight: '700', color: colors.text, marginTop: 4},
  perkSub: {fontSize: 10, color: colors.textMuted, marginTop: 2, textAlign: 'center'},
  promo: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginTop: 16,
    backgroundColor: colors.accentSoft,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#FFD3C2',
    borderStyle: 'dashed',
  },
  promoText: {flex: 1},
  promoTitle: {fontSize: 18, fontWeight: '800', color: colors.accent},
  promoSub: {fontSize: 12, color: colors.textMuted, marginTop: 2},
  promoCode: {fontWeight: '800', color: colors.text},
  promoButton: {
    backgroundColor: colors.accent,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 12,
  },
  promoButtonText: {color: colors.white, fontWeight: '700'},
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    rowGap: 12,
  },
});
