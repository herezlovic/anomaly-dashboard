import type { Sensor, Reading } from './types';
export const SENSORS: Sensor[] = [
  { id: 'temp_01',  label: 'Turbine Temp', unit: '°C',   base: 340,  noise: 8,   anomalyMag: 45 },
  { id: 'vib_01',   label: 'Vibration',    unit: 'mm/s', base: 2.1,  noise: 0.4, anomalyMag: 6  },
  { id: 'pres_01',  label: 'Pressure',     unit: 'bar',  base: 12.4, noise: 0.6, anomalyMag: 4  },
  { id: 'load_01',  label: 'Plant Load',   unit: 'MW',   base: 320,  noise: 12,  anomalyMag: 80 },
];
export function gaussianNoise(std = 1): number {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v) * std;
}
export function isoForestScore(value: number, base: number, noise: number): number {
  const z = Math.abs((value - base) / (noise * 2));
  return Math.min(1, z / 3);
}
export function lofScore(value: number, base: number, noise: number, history: Reading[]): number {
  if (history.length < 5) return 0;
  const recent = history.slice(-5).map(h => h.raw);
  const mean = recent.reduce((a, b) => a + b, 0) / recent.length;
  const localDev = Math.sqrt(recent.reduce((s, v) => s + (v - mean) ** 2, 0) / recent.length);
  const dist = Math.abs(value - mean);
  return localDev > 0 ? Math.min(1, dist / (localDev * 3)) : 0;
}
export function generateReading(sensor: Sensor, tick: number, history: Reading[], forceAnomaly = false): Reading {
  const drift = Math.sin(tick / 60) * sensor.noise * 0.5;
  const raw = sensor.base + drift + gaussianNoise(sensor.noise) +
    (forceAnomaly ? sensor.anomalyMag * (Math.random() > 0.5 ? 1 : -1) : 0);
  const iso = isoForestScore(raw, sensor.base, sensor.noise);
  const lof = lofScore(raw, sensor.base, sensor.noise, history);
  const score = Math.max(iso, lof);
  return { raw: +raw.toFixed(2), iso: +iso.toFixed(3), lof: +lof.toFixed(3), score: +score.toFixed(3), isAnomaly: score > 0.65, tick };
}
export function forecastLoad(history: Reading[]): number[] | null {
  if (history.length < 10) return null;
  const recent = history.slice(-10).map(h => h.raw);
  const trend = (recent[9] - recent[0]) / 9;
  const mean = recent.reduce((a, b) => a + b, 0) / recent.length;
  return Array.from({ length: 6 }, (_, i) => +(mean + trend * (i + 1) + gaussianNoise(4)).toFixed(1));
}
export function getStatus(score: number): 'normal' | 'warning' | 'critical' {
  if (score > 0.65) return 'critical';
  if (score > 0.40) return 'warning';
  return 'normal';
}
export const STATUS_COLOR: Record<string, string> = {
  normal: '#00e5a0', warning: '#f5a623', critical: '#ff3b5c',
};
