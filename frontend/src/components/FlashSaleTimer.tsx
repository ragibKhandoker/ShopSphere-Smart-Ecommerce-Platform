import React, {useEffect, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {colors} from '../theme/colors';

// Counts down to the end of the current day.
const secondsUntilMidnight = () => {
  const now = new Date();
  const end = new Date(now);
  end.setHours(24, 0, 0, 0);
  return Math.max(0, Math.floor((end.getTime() - now.getTime()) / 1000));
};

const pad = (n: number) => String(n).padStart(2, '0');

export default function FlashSaleTimer() {
  const [left, setLeft] = useState(secondsUntilMidnight);

  useEffect(() => {
    const t = setInterval(() => setLeft(secondsUntilMidnight()), 1000);
    return () => clearInterval(t);
  }, []);

  const parts = [
    Math.floor(left / 3600),
    Math.floor((left % 3600) / 60),
    left % 60,
  ];

  return (
    <View style={styles.row}>
      {parts.map((p, i) => (
        <React.Fragment key={i}>
          <View style={styles.box}>
            <Text style={styles.digits}>{pad(p)}</Text>
          </View>
          {i < parts.length - 1 && <Text style={styles.colon}>:</Text>}
        </React.Fragment>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center'},
  box: {
    backgroundColor: colors.accent,
    borderRadius: 6,
    minWidth: 26,
    paddingHorizontal: 4,
    paddingVertical: 2,
    alignItems: 'center',
  },
  digits: {color: colors.white, fontWeight: '800', fontSize: 12},
  colon: {color: colors.accent, fontWeight: '800', marginHorizontal: 3},
});
