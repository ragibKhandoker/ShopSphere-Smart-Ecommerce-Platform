import React, {useEffect, useRef, useState} from 'react';
import {
  Image,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import {Banner} from '../data/products';
import {colors} from '../theme/colors';

const H_PADDING = 16;
const AUTO_SLIDE_MS = 4000;

export default function BannerCarousel({banners}: {banners: Banner[]}) {
  const {width} = useWindowDimensions();
  const slideWidth = width - H_PADDING * 2;
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [index, setIndex] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      const next = (index + 1) % banners.length;
      scrollRef.current?.scrollTo({x: next * slideWidth, animated: true});
      setIndex(next);
    }, AUTO_SLIDE_MS);
    return () => clearInterval(timer);
  }, [index, banners.length, slideWidth]);

  const onScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    setIndex(Math.round(e.nativeEvent.contentOffset.x / slideWidth));
  };

  return (
    <View style={styles.wrapper}>
      <ScrollView
        ref={scrollRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onScrollEnd}
        style={{width: slideWidth}}>
        {banners.map(b => (
          <View
            key={b.id}
            style={[styles.slide, {width: slideWidth, backgroundColor: b.background}]}>
            <View style={[styles.circleLarge, {backgroundColor: b.accent}]} />
            <View style={[styles.circleSmall, {backgroundColor: b.accent}]} />
            <View style={styles.textBlock}>
              <Text style={styles.tag}>{b.tag}</Text>
              <Text style={styles.title}>{b.title}</Text>
              <Text style={styles.subtitle}>{b.subtitle}</Text>
              <Pressable style={styles.cta}>
                <Text style={[styles.ctaText, {color: b.background}]}>
                  {b.cta} →
                </Text>
              </Pressable>
            </View>
            <Image source={{uri: b.image}} style={styles.image} resizeMode="contain" />
          </View>
        ))}
      </ScrollView>
      <View style={styles.dots}>
        {banners.map((b, i) => (
          <View key={b.id} style={[styles.dot, i === index && styles.dotActive]} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {marginTop: 18, paddingHorizontal: H_PADDING},
  slide: {
    height: 170,
    borderRadius: 20,
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 18,
  },
  circleLarge: {
    position: 'absolute',
    right: -40,
    top: -30,
    width: 200,
    height: 200,
    borderRadius: 100,
    opacity: 0.6,
  },
  circleSmall: {
    position: 'absolute',
    left: -30,
    bottom: -40,
    width: 110,
    height: 110,
    borderRadius: 55,
    opacity: 0.35,
  },
  textBlock: {flex: 1.2},
  tag: {
    alignSelf: 'flex-start',
    color: colors.white,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
    backgroundColor: 'rgba(255,255,255,0.22)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    overflow: 'hidden',
  },
  title: {
    color: colors.white,
    fontSize: 20,
    fontWeight: '800',
    marginTop: 8,
    lineHeight: 25,
  },
  subtitle: {color: 'rgba(255,255,255,0.85)', fontSize: 12, marginTop: 4},
  cta: {
    alignSelf: 'flex-start',
    backgroundColor: colors.white,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    marginTop: 12,
  },
  ctaText: {fontSize: 12, fontWeight: '700'},
  image: {flex: 1, height: 140, marginRight: 8},
  dots: {flexDirection: 'row', justifyContent: 'center', marginTop: 10, gap: 6},
  dot: {width: 6, height: 6, borderRadius: 3, backgroundColor: colors.border},
  dotActive: {width: 20, backgroundColor: colors.primary},
});
