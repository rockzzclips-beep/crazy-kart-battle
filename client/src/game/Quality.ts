export type QualityId = 'low' | 'medium' | 'high' | 'ultra';

export interface QualityCfg {
  id: QualityId;
  label: string;
  description: string;
  pixelCap: number;      // highest pixel density used (phones have very dense screens)
  renderScale: number;   // 0.75 = draw at 75% size and stretch (much faster, a bit blurry)
  shadowSize: number;    // shadow sharpness (0 = no shadows)
  density: number;       // how much scenery (trees, buildings, ...)
  particles: number;     // sparks and flames
  weather: number;       // snow / sprinkles
  kartDetail: 'low' | 'high';
  viewScale: number;     // how far you can see (fog distance)
}

export const QUALITIES: Record<QualityId, QualityCfg> = {
  low: {
    id: 'low', label: 'Low',
    description: 'Fastest. No shadows, much less scenery, fewer sparks, lower resolution. Best for old or low-end phones.',
    pixelCap: 1, renderScale: 0.75, shadowSize: 0, density: 0.35, particles: 40, weather: 60, kartDetail: 'low', viewScale: 0.7,
  },
  medium: {
    id: 'medium', label: 'Medium',
    description: 'Balanced. Simple shadows, normal scenery, sharp picture. Recommended for most phones.',
    pixelCap: 1, renderScale: 1, shadowSize: 1024, density: 0.6, particles: 80, weather: 100, kartDetail: 'low', viewScale: 0.85,
  },
  high: {
    id: 'high', label: 'High',
    description: 'Good looking. Sharper shadows, full scenery, detailed karts. For fast phones and most PCs.',
    pixelCap: 1.5, renderScale: 1, shadowSize: 2048, density: 1, particles: 160, weather: 220, kartDetail: 'high', viewScale: 1,
  },
  ultra: {
    id: 'ultra',
    label: 'Ultra',
    description: 'Best looking. Biggest shadows, extra scenery, full resolution, farthest view. For strong PCs. May make phones hot and drain the battery.',
    pixelCap: 2, renderScale: 1, shadowSize: 4096, density: 1.4, particles: 260, weather: 350, kartDetail: 'high', viewScale: 1.15,
  },
};

export const QUALITY_ORDER: QualityId[] = ['low', 'medium', 'high', 'ultra'];

/** A sensible starting point for this device. */
export function recommendedQuality(isMobile: boolean): QualityId {
  if (!isMobile) return 'high';
  const nav = navigator as Navigator & { deviceMemory?: number };
  const mem = nav.deviceMemory ?? 4;
  const cores = navigator.hardwareConcurrency ?? 4;
  return mem <= 3 || cores <= 4 ? 'low' : 'medium';
}
