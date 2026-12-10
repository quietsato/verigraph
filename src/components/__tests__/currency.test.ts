import { expect, test } from 'vitest';
import { DEFAULT_JPY_RATE, formatCost, loadJpyRate } from '../currency.ts';

test('formats USD in cents and JPY in whole yen at the given rate', () => {
  expect(formatCost(1.234, 'USD', 150, 'en')).toBe('$1.23');
  expect(formatCost(0.01, 'JPY', 150, 'ja')).toBe('￥2');
  expect(formatCost(12.5, 'JPY', 155.5, 'en')).toBe('¥1,944');
});

test('a stored rate that is not a positive number falls back to the default', () => {
  const storage = (value: string) => ({ getItem: () => value, setItem: () => {} });
  expect(loadJpyRate(storage('0'))).toBe(DEFAULT_JPY_RATE);
  expect(loadJpyRate(storage('abc'))).toBe(DEFAULT_JPY_RATE);
  expect(loadJpyRate(storage('148.2'))).toBe(148.2);
});
