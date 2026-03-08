export interface Sensor {
  id: string;
  label: string;
  unit: string;
  base: number;
  noise: number;
  anomalyMag: number;
}

export interface Reading {
  raw: number;
  iso: number;
  lof: number;
  score: number;
  isAnomaly: boolean;
  tick: number;
}

export interface Alert {
  sensor: string;
  value: string;
  score: number;
  severity: 'warning' | 'critical';
  time: string;
}

export type Status = 'normal' | 'warning' | 'critical';
