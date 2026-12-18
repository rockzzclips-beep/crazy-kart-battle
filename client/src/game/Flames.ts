/**
 * Nitro flame styles. Each one changes how the flames behind your kart look and move while you use nitro,
 * and the colour of the sparks. They are bought with coins in the garage ("Nitro" tab).
 * The order is the flame number saved in your profile and sent to other players: only add at the END.
 */
export type FlameMode =
  | 'solid'      // one cone, flickering
  | 'twin'       // a bright core inside a coloured cone
  | 'rainbow'    // the colour cycles through the rainbow
  | 'strobe'     // fast lightning-like flashes
  | 'ember';     // slow, big, rolling dark fire with rising embers

export interface FlameStyle {
  name: string;
  blurb: string;
  cost: number;       // coins
  level: number;      // player level needed
  outer: number;      // main flame colour
  core: number;       // hot centre colour
  mode: FlameMode;
  len: number;        // flame length multiplier
  width: number;      // flame width multiplier
}

export const FLAMES: FlameStyle[] = [
  { name: 'Classic', blurb: 'The orange flame everyone starts with.', cost: 0, level: 1, outer: 0xff8a1f, core: 0xffe08a, mode: 'solid', len: 1, width: 1 },
  { name: 'Ice Blast', blurb: 'A freezing blue flame with a white-hot core.', cost: 150, level: 2, outer: 0x39c6ff, core: 0xe6fbff, mode: 'twin', len: 1.1, width: 1 },
  { name: 'Toxic', blurb: 'A long, glowing green flame.', cost: 250, level: 3, outer: 0x4cff3a, core: 0xeaffc8, mode: 'solid', len: 1.3, width: 1 },
  { name: 'Royal', blurb: 'Purple fire with a pale centre.', cost: 300, level: 4, outer: 0xa24bff, core: 0xf0dcff, mode: 'twin', len: 1.15, width: 1.1 },
  { name: 'Rainbow', blurb: 'The colours roll through the whole rainbow.', cost: 600, level: 6, outer: 0xff4040, core: 0xffffff, mode: 'rainbow', len: 1.25, width: 1.1 },
  { name: 'Plasma', blurb: 'A thick pink plasma jet with a white core.', cost: 800, level: 8, outer: 0xff4fd8, core: 0xffffff, mode: 'twin', len: 1.55, width: 1.25 },
  { name: 'Lightning', blurb: 'Yellow bolts that flash and crackle.', cost: 1000, level: 10, outer: 0xffe500, core: 0xffffff, mode: 'strobe', len: 1.45, width: 0.9 },
  { name: 'Doom Fire', blurb: 'Slow, huge, dark fire with red embers.', cost: 1500, level: 12, outer: 0x6b00c8, core: 0xff2a2a, mode: 'ember', len: 1.7, width: 1.5 },
];

const hsl = (h: number): number => {
  // hue 0..1 -> 0xRRGGBB, fully saturated, medium-bright
  const l = 0.55, a = Math.min(l, 1 - l);
  const f = (n: number) => { const k = (n + h * 12) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return (f(0) << 16) | (f(8) << 8) | f(4);
};

/** The spark colour for this flame at a moment in time (t in seconds). */
export function flameSparkColor(f: FlameStyle, t: number, rnd: () => number): number {
  switch (f.mode) {
    case 'rainbow': return hsl((t * 0.9 + rnd() * 0.3) % 1);
    case 'strobe': return rnd() < 0.5 ? 0xffffff : f.outer;
    case 'ember': return rnd() < 0.6 ? f.core : f.outer;
    case 'twin': return rnd() < 0.4 ? f.core : f.outer;
    default: return f.outer;
  }
}
export { hsl as rainbowColor };
