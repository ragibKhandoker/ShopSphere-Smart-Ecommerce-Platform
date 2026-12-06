import React from 'react';
import {Image, Pressable, StyleSheet, Text, View} from 'react-native';
import {Product} from '../data/products';
import {colors, formatPrice} from '../theme/colors';

type Props = {
  product: Product;
  width: number;
  liked: boolean;
  onToggleLike: (id: string) => void;
  onAddToCart: (id: string) => void;
};

export default function ProductCard({
  product,
  width,
  liked,
  onToggleLike,
  onAddToCart,
}: Props) {
  return (
    <View style={[styles.card, {width}]}>
      <View style={styles.imageBox}>
        <Image
          source={{uri: product.image}}
          style={styles.image}
          resizeMode="contain"
        />
        {product.discount > 0 && (
          <View style={styles.discount}>
            <Text style={styles.discountText}>-{product.discount}%</Text>
          </View>
        )}
        <Pressable
          style={styles.like}
          hitSlop={6}
          onPress={() => onToggleLike(product.id)}>
          <Text style={[styles.likeIcon, liked && styles.likeIconActive]}>
            {liked ? '♥' : '♡'}
          </Text>
        </Pressable>
      </View>

      <View style={styles.info}>
        <Text style={styles.brand}>{product.brand}</Text>
        <Text style={styles.title} numberOfLines={2}>
          {product.title}
        </Text>
        <View style={styles.ratingRow}>
          <Text style={styles.star}>★</Text>
          <Text style={styles.rating}>{product.rating.toFixed(1)}</Text>
          <Text style={styles.reviews}>({product.reviews})</Text>
        </View>
        <View style={styles.bottomRow}>
          <View style={styles.priceBlock}>
            <Text style={styles.price}>{formatPrice(product.price)}</Text>
            <Text style={styles.oldPrice}>{formatPrice(product.oldPrice)}</Text>
          </View>
          <Pressable
            style={({pressed}) => [styles.addButton, pressed && styles.pressed]}
            onPress={() => onAddToCart(product.id)}>
            <Text style={styles.addText}>+</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    overflow: 'hidden',
    elevation: 2,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 8,
    shadowOffset: {width: 0, height: 2},
  },
  imageBox: {
    height: 140,
    backgroundColor: '#F3F4F8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  image: {width: '80%', height: '85%'},
  discount: {
    position: 'absolute',
    top: 10,
    left: 10,
    backgroundColor: colors.accent,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  discountText: {color: colors.white, fontSize: 11, fontWeight: '700'},
  like: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 2,
  },
  likeIcon: {fontSize: 18, color: colors.textMuted, marginTop: -2},
  likeIconActive: {color: colors.danger},
  info: {padding: 10},
  brand: {
    fontSize: 11,
    color: colors.primary,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  title: {
    fontSize: 13,
    color: colors.text,
    fontWeight: '600',
    marginTop: 3,
    minHeight: 34,
  },
  ratingRow: {flexDirection: 'row', alignItems: 'center', marginTop: 4},
  star: {color: colors.star, fontSize: 13},
  rating: {fontSize: 12, fontWeight: '700', color: colors.text, marginLeft: 3},
  reviews: {fontSize: 11, color: colors.textLight, marginLeft: 3},
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    marginTop: 6,
  },
  priceBlock: {flexShrink: 1},
  price: {fontSize: 15, fontWeight: '800', color: colors.text},
  oldPrice: {
    fontSize: 11,
    color: colors.textLight,
    textDecorationLine: 'line-through',
  },
  addButton: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {opacity: 0.7, transform: [{scale: 0.94}]},
  addText: {color: colors.white, fontSize: 20, fontWeight: '600', marginTop: -2},
});
