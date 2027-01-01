import { describe, expect, it } from 'vitest';
import {
  loadTubeSizePresets,
  normalizeTubeHint,
  resolveTubeHint,
} from './TubeSizeRegistry.js';

describe('TubeSizeRegistry', () => {
  it('loads the 7 presets with exact values mirroring the frontend table', () => {
    const presets = loadTubeSizePresets();
    expect(presets.length).toBe(7);
    expect(presets.map((p) => p.sizeLabel)).toEqual([
      '0.2 mL',
      '0.5 mL',
      '1.5 mL',
      '2 mL',
      '5 mL',
      '15 mL',
      '50 mL',
    ]);
    expect(presets.map((p) => p.maxVolume_uL)).toEqual([
      200, 500, 1500, 2000, 5000, 15000, 50000,
    ]);
    expect(presets.map((p) => p.wellShape)).toEqual([
      'round',
      'round',
      'round',
      'round',
      'round',
      'conical',
      'conical',
    ]);
    const fifteen = presets.find((p) => p.sizeLabel === '1.5 mL');
    expect(fifteen?.maxVolume_uL).toBe(1500);
    // Every preset carries hints.
    for (const p of presets) {
      expect(p.hints.length).toBeGreaterThan(0);
    }
  });

  it('is cached — repeated calls return equal data', () => {
    expect(loadTubeSizePresets()).toEqual(loadTubeSizePresets());
  });

  it('normalizeTubeHint lowercases and strips spaces, nothing else', () => {
    expect(normalizeTubeHint('1.5 mL')).toBe('1.5ml');
    expect(normalizeTubeHint('1P5ml')).toBe('1p5ml');
    expect(normalizeTubeHint(' 50  mL ')).toBe('50ml');
  });

  it('resolveTubeHint hits the 1.5 mL preset via several spellings', () => {
    for (const hint of ['1.5ml', '1.5 mL', '1P5ml']) {
      const preset = resolveTubeHint(hint);
      expect(preset?.sizeLabel).toBe('1.5 mL');
      expect(preset?.maxVolume_uL).toBe(1500);
      expect(preset?.wellShape).toBe('round');
    }
  });

  it('resolveTubeHint hits the 50 mL preset from the enum-style hint', () => {
    const preset = resolveTubeHint('50ml');
    expect(preset?.sizeLabel).toBe('50 mL');
    expect(preset?.maxVolume_uL).toBe(50000);
    expect(preset?.wellShape).toBe('conical');
  });

  it('resolveTubeHint returns undefined for nonsense', () => {
    expect(resolveTubeHint('banana')).toBeUndefined();
  });
});
