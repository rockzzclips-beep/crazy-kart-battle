/**
 * Everything that makes one track different lives in a TrackDef.
 * To add a new track later you only add one more object to TRACKS.
 */

/** Waveform names (same as the browser's OscillatorType, so the server needs no DOM types). */
export type MusicWave = 'sine' | 'square' | 'sawtooth' | 'triangle';

export interface Theme {
  sky: number;            // horizon / fog colour
  skyTop: number;         // top of the sky dome
  sunDisc: number;        // colour of the sun or moon disc (0 = none)
  fogNear: number;
  fogFar: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  sunColor: number;
  sunIntensity: number;
  ground: number;
  roadBase: string;       // CSS colours (drawn onto a canvas texture)
  roadEdge: string;
  roadCenter: string;
  wallA: string;
  wallB: string;
  wallGlow: boolean;      // true = walls light up (neon city)
  rampColor: number;
  obstacleColor: number;
  dirt: string;           // shortcut surface
}

export interface MusicDef {
  bpm: number;
  root: number;           // lead root note in Hz
  scale: number[];        // semitone steps
  wave: MusicWave;
  bassWave: MusicWave;
  bass: number[];         // semitone pattern for the bass line (one per 8th note)
  lead: number;           // lead volume 0..1
}

export type AmbienceKind = 'waves' | 'wind' | 'hum' | 'none';
export type SceneryKind = 'tropical' | 'neon' | 'frozen' | 'desert' | 'candy';
export type FallingKind = 'snow' | 'sprinkles' | 'none';
export type ObstacleKind = 'barrel' | 'cone' | 'rock' | 'ice' | 'candy';

export interface RampDef { at: number; lat: number; halfWidth: number }
export interface ObstacleDef { at: number; lat: number; kind: ObstacleKind }
/** A narrow dirt road that cuts across the inside of a corner. */
export interface PadDef { at: number; lat: number }
export interface ShortcutDef { mid: number; half: number; bend: number }

export interface TrackDef {
  id: string;
  name: string;
  icon: string;
  laps: number;
  points: [number, number][];
  halfWidth: number;
  theme: Theme;
  scenery: SceneryKind;
  falling: FallingKind;
  ambience: AmbienceKind;
  music: MusicDef;
  ramps: RampDef[];
  obstacles: ObstacleDef[];
  pads: PadDef[];
  /** Item box rows: fractions of the lap (each row is 3 boxes across the road). */
  items: number[];
  shortcut: ShortcutDef;
}

// ---------------------------------------------------------------------------

const tropical: TrackDef = {
  id: 'tropical', name: 'Tropical Paradise', icon: '🏝️', laps: 3, halfWidth: 8,
  points: [[0,0],[80,-5],[150,-40],[190,-110],[170,-190],[100,-235],[25,-215],[-30,-160],[-100,-135],[-170,-165],[-215,-105],[-185,-30],[-110,-10],[-50,15]],
  theme: {
    sky: 0x7fe3ff, skyTop: 0x2a9df4, sunDisc: 0xfff3a0, fogNear: 200, fogFar: 520, hemiSky: 0xd9f6ff, hemiGround: 0xffe9a8, hemiIntensity: 1.2,
    sunColor: 0xfff3d0, sunIntensity: 1.7, ground: 0xffe3a1,
    roadBase: '#5a5f78', roadEdge: '#ffffff', roadCenter: '#ffd23f',
    wallA: '#ff7a59', wallB: '#fff6dc', wallGlow: false,
    rampColor: 0xffd23f, obstacleColor: 0xff7a59, dirt: '#d9a85a',
  },
  scenery: 'tropical', falling: 'none', ambience: 'waves',
  music: { bpm: 118, root: 261.6, scale: [0,2,4,7,9], wave: 'triangle', bassWave: 'sine', bass: [0,0,7,0,5,5,7,0], lead: 0.8 },
  ramps: [{ at: 0.11, lat: 0, halfWidth: 3.5 }, { at: 0.38, lat: 3, halfWidth: 3.5 }],
  obstacles: [
    { at: 0.18, lat: -4, kind: 'barrel' }, { at: 0.18, lat: 4, kind: 'barrel' },
    { at: 0.30, lat: 0, kind: 'barrel' }, { at: 0.47, lat: -3, kind: 'barrel' },
    { at: 0.55, lat: 3, kind: 'barrel' }, { at: 0.80, lat: 0, kind: 'barrel' },
    { at: 0.88, lat: -4, kind: 'barrel' },
  ],
  items: [0.06, 0.15, 0.34, 0.75, 0.85],
  pads: [{ at: 0.25, lat: 0 }, { at: 0.43, lat: 0 }],
  shortcut: { mid: 0.666, half: 30, bend: 0.35 },
};

const neon: TrackDef = {
  id: 'neon', name: 'Neon City', icon: '🌃', laps: 3, halfWidth: 8,
  points: [[0,0],[100,0],[200,-20],[255,-90],[235,-175],[155,-215],[70,-185],[5,-125],[-65,-175],[-155,-195],[-235,-150],[-255,-70],[-205,-10],[-110,12]],
  theme: {
    sky: 0x1a1040, skyTop: 0x07041c, sunDisc: 0xffb3f0, fogNear: 120, fogFar: 420, hemiSky: 0x9a8cff, hemiGround: 0x3a1f6e, hemiIntensity: 1.0,
    sunColor: 0xb9a8ff, sunIntensity: 0.9, ground: 0x2a1b5e,
    roadBase: '#23233f', roadEdge: '#2ff3ff', roadCenter: '#ff3fd0',
    wallA: '#ff3fd0', wallB: '#2ff3ff', wallGlow: true,
    rampColor: 0x2ff3ff, obstacleColor: 0xff3fd0, dirt: '#4a3a7a',
  },
  scenery: 'neon', falling: 'none', ambience: 'hum',
  music: { bpm: 132, root: 220, scale: [0,3,5,7,10], wave: 'square', bassWave: 'sawtooth', bass: [0,0,0,12,0,0,10,7], lead: 0.45 },
  ramps: [{ at: 0.10, lat: 0, halfWidth: 3.5 }, { at: 0.88, lat: -3, halfWidth: 3.5 }],
  obstacles: [
    { at: 0.16, lat: 3, kind: 'cone' }, { at: 0.22, lat: -4, kind: 'cone' },
    { at: 0.30, lat: 0, kind: 'cone' }, { at: 0.38, lat: 4, kind: 'cone' },
    { at: 0.62, lat: -3, kind: 'cone' }, { at: 0.70, lat: 3, kind: 'cone' },
    { at: 0.78, lat: 0, kind: 'cone' }, { at: 0.84, lat: -4, kind: 'cone' },
  ],
  items: [0.06, 0.34, 0.44, 0.66, 0.92],
  pads: [{ at: 0.26, lat: 0 }, { at: 0.59, lat: 0 }],
  shortcut: { mid: 0.504, half: 22, bend: 0.25 },
};

const frozen: TrackDef = {
  id: 'frozen', name: 'Frozen Mountain', icon: '🏔️', laps: 3, halfWidth: 8,
  points: [[0,0],[90,25],[175,-15],[225,-90],[180,-165],[95,-185],[50,-250],[-30,-290],[-130,-265],[-170,-190],[-110,-125],[-165,-60],[-125,10],[-50,30]],
  theme: {
    sky: 0xcdeeff, skyTop: 0x7cc4ff, sunDisc: 0xffffff, fogNear: 160, fogFar: 460, hemiSky: 0xeaf8ff, hemiGround: 0xb9d9f5, hemiIntensity: 1.25,
    sunColor: 0xffffff, sunIntensity: 1.5, ground: 0xf2faff,
    roadBase: '#8fd0f7', roadEdge: '#ffffff', roadCenter: '#4aa3df',
    wallA: '#3aa3e8', wallB: '#ffffff', wallGlow: false,
    rampColor: 0xffffff, obstacleColor: 0xa5e6ff, dirt: '#dfeaf2',
  },
  scenery: 'frozen', falling: 'snow', ambience: 'wind',
  music: { bpm: 96, root: 392, scale: [0,2,4,6,7,9,11], wave: 'sine', bassWave: 'triangle', bass: [0,0,0,0,7,7,5,5], lead: 0.9 },
  ramps: [{ at: 0.13, lat: 0, halfWidth: 3.5 }, { at: 0.52, lat: -3, halfWidth: 3.5 }],
  obstacles: [
    { at: 0.17, lat: 4, kind: 'ice' }, { at: 0.24, lat: -4, kind: 'ice' },
    { at: 0.33, lat: 0, kind: 'ice' }, { at: 0.44, lat: 3, kind: 'ice' },
    { at: 0.58, lat: -3, kind: 'ice' }, { at: 0.90, lat: 0, kind: 'ice' },
    { at: 0.95, lat: 4, kind: 'ice' },
  ],
  items: [0.06, 0.21, 0.37, 0.62],
  pads: [{ at: 0.28, lat: 0 }, { at: 0.48, lat: 0 }, { at: 0.86, lat: 0 }],
  shortcut: { mid: 0.748, half: 26, bend: 0.25 },
};

const desert: TrackDef = {
  id: 'desert', name: 'Desert Rush', icon: '🏜️', laps: 3, halfWidth: 8,
  points: [[0,0],[119,0],[221,-26],[259,-94],[217,-149],[132,-140],[85,-183],[110,-251],[42,-285],[-51,-259],[-81,-191],[-166,-166],[-225,-98],[-183,-26],[-85,10]],
  theme: {
    sky: 0xffd9a0, skyTop: 0xff9a6a, sunDisc: 0xfff0a0, fogNear: 200, fogFar: 520, hemiSky: 0xfff0cf, hemiGround: 0xf0a860, hemiIntensity: 1.2,
    sunColor: 0xfff0c0, sunIntensity: 1.8, ground: 0xf6c479,
    roadBase: '#7a4a52', roadEdge: '#fff0cf', roadCenter: '#ffb347',
    wallA: '#e8553d', wallB: '#fff0cf', wallGlow: false,
    rampColor: 0xff7a3d, obstacleColor: 0x9a6a3a, dirt: '#e0a860',
  },
  scenery: 'desert', falling: 'none', ambience: 'wind',
  music: { bpm: 108, root: 247, scale: [0,1,4,5,7,8,10], wave: 'sawtooth', bassWave: 'triangle', bass: [0,0,1,0,0,0,7,1], lead: 0.35 },
  ramps: [{ at: 0.10, lat: 0, halfWidth: 3.5 }, { at: 0.88, lat: 3, halfWidth: 3.5 }],
  obstacles: [
    { at: 0.14, lat: -4, kind: 'rock' }, { at: 0.20, lat: 3, kind: 'rock' },
    { at: 0.26, lat: 0, kind: 'rock' }, { at: 0.34, lat: -3, kind: 'rock' },
    { at: 0.62, lat: 3, kind: 'rock' }, { at: 0.70, lat: -4, kind: 'rock' },
    { at: 0.78, lat: 0, kind: 'rock' }, { at: 0.93, lat: 4, kind: 'rock' },
  ],
  items: [0.06, 0.31, 0.57, 0.82],
  pads: [{ at: 0.53, lat: 0 }, { at: 0.75, lat: 0 }],
  shortcut: { mid: 0.458, half: 22, bend: 0.35 },
};

const candy: TrackDef = {
  id: 'candy', name: 'Candy Kingdom', icon: '🍭', laps: 3, halfWidth: 8,
  points: [[187,-170],[212,-82],[132,-38],[42,-68],[0,-74],[-61,-22],[-159,-11],[-193,-90],[-133,-170],[-83,-204],[-95,-265],[-80,-364],[0,-394],[61,-317],[67,-237],[102,-212]],
  theme: {
    sky: 0xffc9ea, skyTop: 0xb58cff, sunDisc: 0xfff5a8, fogNear: 170, fogFar: 480, hemiSky: 0xfff0fa, hemiGround: 0xc9ffe0, hemiIntensity: 1.25,
    sunColor: 0xfff5fb, sunIntensity: 1.5, ground: 0xb8f5d0,
    roadBase: '#6b3e2e', roadEdge: '#fff6fb', roadCenter: '#ff8fc7',
    wallA: '#ff3d6e', wallB: '#fff6fb', wallGlow: false,
    rampColor: 0xff8fc7, obstacleColor: 0x7ad7ff, dirt: '#f3d1a8',
  },
  scenery: 'candy', falling: 'sprinkles', ambience: 'none',
  music: { bpm: 140, root: 523, scale: [0,2,4,5,7,9,11], wave: 'square', bassWave: 'triangle', bass: [0,7,0,7,5,12,5,7], lead: 0.35 },
  ramps: [{ at: 0.12, lat: 0, halfWidth: 3.5 }, { at: 0.40, lat: -3, halfWidth: 3.5 }],
  obstacles: [
    { at: 0.17, lat: 3, kind: 'candy' }, { at: 0.26, lat: -4, kind: 'candy' },
    { at: 0.32, lat: 0, kind: 'candy' }, { at: 0.46, lat: 4, kind: 'candy' },
    { at: 0.74, lat: -3, kind: 'candy' }, { at: 0.82, lat: 3, kind: 'candy' },
    { at: 0.90, lat: 0, kind: 'candy' },
  ],
  items: [0.36, 0.64, 0.78, 0.94],
  pads: [{ at: 0.21, lat: 0 }, { at: 0.5, lat: 0 }],
  shortcut: { mid: 0.570, half: 22, bend: 0.25 },
};

export const TRACKS: TrackDef[] = [tropical, neon, frozen, desert, candy];
