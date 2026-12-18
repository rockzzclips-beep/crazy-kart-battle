import * as THREE from 'three';
import { Input } from './Input';
import { KartModel, KART_DESIGNS, PAINTS, kartSpec, type KartSpec, type KartVisual } from './KartModel';
import { Profile, CUP_POINTS, type RaceMode, type Reward } from './Progress';
import { KartPhysics, type KartControls } from './KartPhysics';
import { Track } from './Track';
import { CameraRig } from './CameraRig';
import { RaceManager, type RacePhase } from './RaceManager';
import { Particles } from './Particles';
import { Ambient } from './Ambient';
import { Sky } from './Sky';
import { AudioManager } from './AudioManager';
import { AIController, DIFFICULTIES, PERSONALITIES, type Difficulty } from './AIController';
import { resolveKartCollisions } from './Collisions';
import { PowerUpSystem, POWERUPS } from './PowerUps';
import { TRACKS, type TrackDef } from './tracks/TrackDef';
import { Hud, type BoardEntry, type RaceHudInfo } from '../ui/Hud';
import { Menu } from '../ui/Menu';
import { EmoteUI } from '../ui/EmoteUI';
import { Screens, type SetupState, type SetupMode, type ScreenId, type GarageDemo } from '../ui/Screens';
import { Lobby } from '../ui/Lobby';
import { Net } from '../net/Net';
import { lookFlame, lookKart, lookPaint, makeLook, type ResultEntry, type RoomSnapshot, type RosterEntry, type SnapMsg, type StartInfo } from '@shared/protocol';
import { INPUT, SNAP } from '@shared/sim/raceSim';
import { itemFromCode } from '@shared/sim/powerupCore';
import { OnlineRace, type RemoteView } from '../net/OnlineRace';
import type { InputState } from '../net/Predictor';
import type { NetStatus } from '../net/Net';
import { QUALITIES, QUALITY_ORDER, recommendedQuality, type QualityId } from './Quality';
import { mulberry32, formatTime } from '../utils/format';
import { toon, addOutline } from './toon';
import { FLAMES, flameSparkColor } from './Flames';

const PHYSICS_STEP = 1 / 60;   // physics always runs at a fixed 60 Hz
const SPARK_COLORS = [0xaee7ff, 0xffa31f, 0xff4fd8];   // drift level 0, 1, 2
const NITRO_FLAME = 0xff8a1f;
const DRIFT_FLAME = 0x4fc3ff;
const MAX_CPU = 11;
const CPU_COLORS = [0x3bb4ff, 0xffd23f, 0x7cf29a, 0xb28cff, 0xff8a3d, 0x2fe3d1, 0xff5fa2, 0xa0e63c, 0x8f7bff, 0xf2f2f7, 0x6bd6ff];
const DEMO_CPU = 5;                // karts racing behind the main menu
const CUP_LAPS = 2;                // laps per race in a championship
const GARAGE_POS = new THREE.Vector3(0, 0, -3000);   // the garage turntable is built far away from every track

type View = 'menu' | 'garage' | 'race';

/** A championship in progress. Racer numbers are the same in every race of the cup. */
interface Champ { tracks: number[]; round: number; points: number[]; placeSum: number[] }

const ordinal = (n: number): string => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);
const CPU_ACCENTS = [0xffffff, 0xff4f6d, 0x2a2d3a, 0xffd23f, 0xffffff, 0xff4f6d, 0xffffff, 0x2a2d3a, 0xffd23f, 0xff4f6d, 0x2a2d3a];

/** One driver on the track: the player or a CPU. */
interface Racer {
  id: number;                 // 0 = player
  sid: number;                // the racer number the server uses (online races)
  name: string;
  isPlayer: boolean;
  color: number;
  physics: KartPhysics;
  model: KartModel;
  controls: KartControls;
  visual: KartVisual;
  ai: AIController | null;
}

const newControls = (): KartControls => ({
  throttle: false, brake: false, steer: 0, drift: false, nitro: false, jump: false, autoStop: false,
});
const newVisual = (): KartVisual => ({
  speed: 0, steer: 0, throttle: false, braking: false, drifting: false, driftDir: 0,
  boosting: false, boostColor: NITRO_FLAME, airborne: false, vy: 0, shield: false,
});

/** Owns the renderer, scene and main loop. Everything else plugs into this. */
export class Game {
  private readonly isMobile = Input.isTouchDevice();
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(62, 1, 0.5, 900);
  private readonly hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
  private readonly sun = new THREE.DirectionalLight(0xffffff, 1.6);
  private readonly input = new Input();
  private readonly audio = new AudioManager();
  private readonly cameraRig = new CameraRig(this.camera);
  private particles!: Particles;
  private readonly hud: Hud;
  private menu!: Menu;
  private lobby!: Lobby;
  private readonly net = new Net();
  private onlineRacing = false;
  private online: OnlineRace | null = null;
  private sidMap = new Map<number, Racer>();
  private itemHold = 0;
  private lapsOverride: number | null = null;
  private readonly camPos = new THREE.Vector3();
  private readonly tmpPos = new THREE.Vector3();

  private racers: Racer[] = [];
  private physicsList: KartPhysics[] = [];
  private indices: number[] = [];
  private others: KartPhysics[] = [];
  private board: BoardEntry[] = [];
  private boardTimer = 0;
  private place = 1;
  /** What the HUD reads: your solo race, or the live online race. */
  private get raceView(): RaceHudInfo { return this.online ?? this.race; }
  private order: number[] = [];
  private powerUps!: PowerUpSystem;
  private itemRequested = false;

  private cpuCount = 5;
  private difficulty: Difficulty = 'normal';
  private quality: QualityId = 'medium';
  private showFps = false;
  private sensitivity = 1;
  private sfx = 0.7;
  private music = 0.5;
  private fpsFrames = 0;
  private fpsTime = 0;
  private toastTimer = 0;
  private readonly profile = new Profile();
  private screens!: Screens;
  private emotes!: EmoteUI;
  private view: View = 'menu';
  private raceMode: RaceMode = 'quick';
  private setup!: SetupState;
  private champ: Champ | null = null;
  private demoTimer = 0;
  private garage: { group: THREE.Group; model: KartModel | null; angle: number; t: number; k: number; p: number; f: number } | null = null;
  private garageWant = { k: 0, p: 0, f: 0 };
  private garageDemo: GarageDemo = { brake: false, boost: false, drift: false };
  /** The karts racing behind the main menu are all driven by the computer. */
  private get demo(): boolean { return this.view === 'menu'; }
  private sky: Sky | null = null;
  private track!: Track;
  private race!: RaceManager;
  private def!: TrackDef;
  private trackIndex = 0;
  private ambient: Ambient | null = null;

  private accumulator = 0;
  private lastTime = 0;
  private lastCount = 4;
  private lastLaps = 0;
  private lastPhase: RacePhase = 'countdown';
  private bump = false;
  private bumpCooldown = 0;

  constructor(private readonly container: HTMLElement) {
    // ---- the player's saved choices ----
    let sAuto = this.isMobile;
    let sQuality: string = recommendedQuality(this.isMobile);
    try {
      const auto = localStorage.getItem('ckb.auto');
      if (auto !== null) sAuto = auto === '1';
      sQuality = localStorage.getItem('ckb.quality') ?? sQuality;
      this.showFps = localStorage.getItem('ckb.fps') === '1';
      this.sensitivity = Number(localStorage.getItem('ckb.sens') ?? 1) || 1;
      this.sfx = Number(localStorage.getItem('ckb.sfx') ?? 0.7);
      this.music = Number(localStorage.getItem('ckb.music') ?? 0.5);
    } catch { /* storage may be blocked */ }
    this.setup = this.loadSetup();
    this.cpuCount = this.setup.cpu;
    this.difficulty = this.setup.difficulty as Difficulty;
    this.quality = (QUALITY_ORDER as string[]).includes(sQuality) ? (sQuality as QualityId) : recommendedQuality(this.isMobile);
    this.input.autoGas = sAuto;
    this.input.steerSensitivity = this.sensitivity;
    this.audio.setSfxVolume(this.sfx);
    this.audio.setMusicVolume(this.music);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isMobile,
      powerPreference: 'high-performance',
    });
    this.renderer.shadowMap.enabled = true;
    // One shadow type for every quality level (changing it while playing is not reliable).
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color(0x8fd3ff);
    this.scene.fog = new THREE.Fog(0x8fd3ff, 150, 420);

    this.sun.castShadow = true;
    const cam = this.sun.shadow.camera;
    cam.left = -40; cam.right = 40; cam.top = 40; cam.bottom = -40; cam.near = 1; cam.far = 150;
    this.sun.shadow.bias = -0.0005;
    this.scene.add(this.hemi, this.sun, this.sun.target);

    this.particles = new Particles(QUALITIES[this.quality].particles);
    this.scene.add(this.particles.points);
    this.applyRenderQuality();

    this.hud = new Hud({
      onRestart: () => { if (this.onlineRacing) this.lobby.open(); else this.restart(); },
      onMenu: () => this.openMenu(),
      onFullscreen: () => this.toggleFullscreen(),
      onAutoGas: () => this.setAutoGas(!this.input.autoGas),
      onRespawn: () => this.input.requestRespawn(),
      onNext: () => this.nextCupRace(),
      onQuit: () => this.quitToMenu(),
    });
    this.hud.showTouchControls(this.isMobile);
    this.hud.setAutoGas(sAuto);
    this.hud.setVisible(false);              // the HUD only shows while racing
    this.hud.suppressResults = true;

    this.menu = new Menu({
      qualities: QUALITY_ORDER.map((id) => ({ id, label: QUALITIES[id].label, description: QUALITIES[id].description })),
      recommendedQuality: recommendedQuality(this.isMobile),
    }, {
      onQuality: (q) => { if (this.blockedOnline()) return; this.setQuality(q as QualityId); },
      onAutoGas: (on) => this.setAutoGas(on),
      onSensitivity: (v) => { this.sensitivity = v; this.input.steerSensitivity = v; this.save('ckb.sens', String(v)); },
      onSfx: (v) => { this.sfx = v; this.audio.setSfxVolume(v); this.save('ckb.sfx', String(v)); },
      onMusic: (v) => { this.music = v; this.audio.setMusicVolume(v); this.save('ckb.music', String(v)); },
      onShowFps: (on) => { this.showFps = on; this.save('ckb.fps', on ? '1' : '0'); if (!on) this.hud.setFps(null); },
      onFullscreen: () => this.toggleFullscreen(),
      onRestart: () => { if (this.blockedOnline()) return; this.restart(); },
      onQuit: () => this.quitToMenu(),
      onClose: () => { this.input.releaseAll(); },
    });

    this.lobby = new Lobby(this.net, {
      trackNames: TRACKS.map((t) => ({ icon: t.icon, name: t.name })),
      kartNames: KART_DESIGNS.map((k) => k.name),
      currentKart: () => this.profile.data.kart,
      ownsKart: (i) => this.profile.ownsKart(i),
      lookOf: (k) => makeLook(k, this.profile.data.paint, this.profile.data.flame),
      isRacingOnline: () => this.onlineRacing,
      onStartRace: (info) => this.startOnline(info),
      onSnapshot: (snap) => this.onRoomSnapshot(snap),
      onEmote: (_pid, name, i, mine) => this.emotes.receive(name, i, mine),
      onKartChosen: (i) => { if (this.profile.selectLook(i, this.profile.data.paint)) this.applyLook(false); },
      onSnap: (m: SnapMsg) => { this.online?.onSnapshot(m); },
      onResults: (list: ResultEntry[]) => { this.online?.onResults(list); },
      onStatus: (st: NetStatus) => this.onNetStatus(st),
      onLeft: () => { if (this.onlineRacing) this.endOnline(); },
    });

    this.profile.trackNames = TRACKS.map((t) => t.name);
    this.emotes = new EmoteUI({
      send: (i) => this.lobby.sendEmote(i),
      level: () => this.profile.level,
      onReceive: () => this.audio.play('pop'),
    });

    this.screens = new Screens({
      profile: this.profile,
      tracks: TRACKS.map((t) => ({ icon: t.icon, name: t.name, sky: '#' + t.theme.sky.toString(16).padStart(6, '0'), top: '#' + t.theme.skyTop.toString(16).padStart(6, '0'), laps: t.laps })),
      maxCpu: MAX_CPU,
      difficulties: DIFFICULTIES,
      isMobile: this.isMobile,
      canFullscreen: () => this.canFullscreen(),
      getSetup: () => ({ ...this.setup }),
      saveSetup: (s) => { this.setup = { ...s }; this.persistSetup(); },
      onStartRace: (s) => this.startSolo(s),
      onOnline: (focus) => this.lobby.open(focus),
      onSettings: () => { this.syncMenu(); this.menu.open('settings'); },
      onFullscreen: () => this.toggleFullscreen(),
      onScreen: (id) => this.onScreen(id),
      onGaragePreview: (k, p, f, demo) => { this.garageWant = { k, p, f }; this.garageDemo = demo; },
      onLookChanged: () => this.applyLook(true),
      onName: (n) => { try { localStorage.setItem('ckb.name', n); } catch { /* ignore */ } this.lobby.setName(n); this.screens.refresh(); },
      toast: (m, ms = 2500) => this.showToast(m, ms),
    });

    this.loadTrack(this.setup.track, true);

    window.addEventListener('resize', () => this.resize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 200));
    document.addEventListener('fullscreenchange', () => { this.resize(); this.syncMenu(); });
    document.addEventListener('webkitfullscreenchange', () => { this.resize(); this.syncMenu(); });
    this.resize();
    this.syncMenu();
    if (!this.showFps) this.hud.setFps(null);
    this.screens.show('main');
  }

  start(): void {
    this.restart();
    this.lastTime = performance.now();
    requestAnimationFrame(this.loop);
  }

  // ---------------------------------------------------------------- settings

  /** CPU racers wait longer before using items on Easy. */
  private aiItemSkill(): number {
    return this.difficulty === 'easy' ? 1.8 : this.difficulty === 'hard' ? 0.7 : 1;
  }

  private save(key: string, value: string): void {
    try { localStorage.setItem(key, value); } catch { /* ignore */ }
  }

  private loadSetup(): SetupState {
    const d: SetupState = { mode: 'quick', track: 0, cpu: 5, difficulty: 'normal', cupLength: 3 };
    try {
      const raw = localStorage.getItem('ckb.setup');
      let o: Partial<SetupState> = {};
      if (raw) o = JSON.parse(raw) as Partial<SetupState>;
      else {                       // first run of this version: carry over the older saved choices
        const cpu = localStorage.getItem('ckb.cpu');
        o = { track: Number(localStorage.getItem('ckb.track') ?? 0) || 0, cpu: cpu !== null ? Number(cpu) : 5, difficulty: localStorage.getItem('ckb.diff') ?? 'normal' };
      }
      if (o.mode === 'quick' || o.mode === 'trial' || o.mode === 'champ') d.mode = o.mode;
      if (typeof o.track === 'number' && Number.isInteger(o.track) && o.track >= 0 && o.track < TRACKS.length) d.track = o.track;
      if (typeof o.cpu === 'number' && Number.isInteger(o.cpu) && o.cpu >= 0 && o.cpu <= MAX_CPU) d.cpu = o.cpu;
      if (typeof o.difficulty === 'string' && (DIFFICULTIES as string[]).includes(o.difficulty)) d.difficulty = o.difficulty;
      if (o.cupLength === 3 || o.cupLength === 5) d.cupLength = o.cupLength;
    } catch { /* ignore a damaged save */ }
    return d;
  }

  private persistSetup(): void {
    try { localStorage.setItem('ckb.setup', JSON.stringify(this.setup)); } catch { /* ignore */ }
  }

  private setAutoGas(on: boolean): void {
    this.input.autoGas = on;
    this.save('ckb.auto', on ? '1' : '0');
    this.hud.setAutoGas(on);
    this.syncMenu();
  }

  /** Graphics quality: changes resolution, shadows, scenery, sparks and weather. */
  private setQuality(id: QualityId): void {
    this.quality = id;
    this.save('ckb.quality', id);
    this.applyRenderQuality();
    this.scene.remove(this.particles.points);
    this.particles.dispose();
    this.particles = new Particles(QUALITIES[id].particles);
    this.scene.add(this.particles.points);
    this.buildRacers();          // karts get more or less detail
    this.loadTrack(this.trackIndex);   // rebuilds scenery and weather, then restarts
    this.resize();
    this.syncMenu();
  }

  /** The parts of the quality setting that do not need anything rebuilt. */
  private applyRenderQuality(): void {
    const q = QUALITIES[this.quality];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, q.pixelCap) * q.renderScale);
    const on = q.shadowSize > 0;
    this.sun.castShadow = on;
    if (on) {
      this.sun.shadow.mapSize.set(q.shadowSize, q.shadowSize);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;     // rebuilt at the new size on the next frame
    }
  }

  private syncMenu(): void {
    this.menu.sync({
      quality: this.quality, autoGas: this.input.autoGas, sensitivity: this.sensitivity,
      sfx: this.sfx, music: this.music, showFps: this.showFps,
      fullscreen: this.isFullscreen(), canFullscreen: this.canFullscreen(), isMobile: this.isMobile,
    });
  }

  private openMenu(): void {
    this.input.releaseAll();
    this.syncMenu();
    this.menu.open();
  }

  // ---------------------------------------------------------------- online rooms

  /** True (with a message) when a setting belongs to the room host right now. */
  private blockedOnline(): boolean {
    if (!this.onlineRacing) return false;
    this.showToast('Online race: the room host controls this. Use the lobby after the race.', 3500);
    this.syncMenu();
    return true;
  }

  /**
   * The host pressed Start (or you rejoined a running race). The SERVER runs the race: this
   * browser sends button presses, predicts your own kart, and draws what the server reports.
   */
  private startOnline(info: StartInfo): void {
    this.menu.close();
    this.lobby.close();
    if (info.resume && this.online) {            // rejoined after a dropped connection: carry on
      this.online.resync();
      this.showToast('Back in the race!', 2500);
      return;
    }
    this.screens.show('none');
    this.champ = null;
    this.raceMode = 'online';
    this.setView('race');
    this.onlineRacing = true;
    this.hud.setOnline(true);
    this.lapsOverride = info.settings.laps;
    this.difficulty = info.settings.difficulty;
    this.loadTrack(info.settings.track, true, true);       // the track and its look; racers come from the roster
    this.buildOnlineRacers(info);
    this.online = new OnlineRace(this.net, this.track, this.racers[0].physics, info);
    this.powerUps.reset(this.racers.length);
    this.lastCount = 4;
    this.lastLaps = 0;
    this.lastPhase = 'countdown';
    this.hud.hideResults();
    this.syncMenu();
  }

  /** The online race is over (or you left): back to the main menu. */
  private endOnline(): void {
    if (!this.onlineRacing) return;
    this.online = null;
    this.sidMap.clear();
    this.onlineRacing = false;
    this.hud.setOnline(false);
    this.lapsOverride = null;
    this.raceMode = 'quick';
    this.cpuCount = this.setup.cpu;
    this.difficulty = this.setup.difficulty as Difficulty;
    this.setView('menu');
    this.screens.show('main');
    this.syncMenu();
  }

  private onRoomSnapshot(s: RoomSnapshot): void {
    if (this.onlineRacing && s.status === 'lobby') {     // the host sent everyone back to the lobby (or the race ended)
      this.endOnline();
      this.lobby.open();
    }
  }

  private onNetStatus(st: NetStatus): void {
    if (!this.onlineRacing) return;
    if (st === 'reconnecting') this.showToast('Connection lost. Reconnecting… the computer is driving your kart.', 6000);
    else if (st === 'connected') this.showToast('Reconnected.', 2000);
    else if (st === 'closed') { this.showToast('Disconnected from the room.', 4000); this.endOnline(); }
  }

  /** Creates a kart for everybody on the roster. You are always racers[0]. */
  private buildOnlineRacers(info: StartInfo): void {
    for (const r of this.racers) { this.scene.remove(r.model.root); r.model.dispose(); }
    this.racers = [];
    this.sidMap.clear();
    const roster = info.racers ?? [];
    const me = info.you ?? 0;
    const make = (e: RosterEntry, isMe: boolean): Racer => {
      let spec: KartSpec;
      if (e.cpu < 0) {
        spec = kartSpec(lookKart(e.kart), lookPaint(e.kart), lookFlame(e.kart));     // players: their kart, paint and flame
      } else {
        spec = {
          style: KART_DESIGNS[(e.cpu + 1) % KART_DESIGNS.length].style,
          bodyColor: CPU_COLORS[e.cpu % CPU_COLORS.length],
          accentColor: CPU_ACCENTS[e.cpu % CPU_ACCENTS.length],
          flame: (e.cpu * 3 + 1) % FLAMES.length,
        };
      }
      const r = this.makeRacer(isMe ? 0 : this.racers.length, e.name, spec.bodyColor, spec, isMe ? 'high' : QUALITIES[this.quality].kartDetail);
      r.sid = e.i;
      r.isPlayer = isMe;
      r.name = isMe ? 'You' : e.name;
      this.sidMap.set(e.i, r);
      return r;
    };
    const mine = roster.find((e) => e.i === me);
    if (mine) this.racers.push(make(mine, true));
    for (const e of roster) if (e.i !== me) this.racers.push(make(e, false));
    this.physicsList = this.racers.map((r) => r.physics);
    this.board = this.racers.map((r) => ({ name: r.name, isPlayer: r.isPlayer, finished: false, time: 0, color: r.color }));
  }

  // ---------------------------------------------------------------- one frame of an online race

  private lastOnlineInput: InputState = { s: 0, f: 0 };

  /** Reads your buttons in the format the server understands. */
  private readOnlineInput(): InputState {
    const i = this.input;
    let f = 0;
    if (i.throttle) f |= INPUT.throttle;
    if (i.brake) f |= INPUT.brake;
    if (i.drift) f |= INPUT.drift;
    if (i.nitro) f |= INPUT.nitro;
    if (i.jump) f |= INPUT.jump;
    if (this.itemHold > 0) { f |= INPUT.item; this.itemHold--; }      // held for a few steps so the server never misses it
    this.lastOnlineInput = { s: Math.round(i.steer * 100), f };
    return this.lastOnlineInput;
  }

  private onlineFrame(o: OnlineRace, dt: number): void {
    const me = this.racers[0];
    o.update(dt, () => this.readOnlineInput(), performance.now());
    if (o.justSynced) this.cameraRig.snap(this.cameraTarget(), me.physics.yaw);

    // Other racers: smoothed positions from the server
    for (const r of this.racers) {
      if (r.isPlayer) continue;
      const v = o.remoteView(r.sid);
      if (v) this.applyRemote(r, v);
    }
    me.controls.throttle = (this.lastOnlineInput.f & INPUT.throttle) !== 0;
    me.controls.brake = (this.lastOnlineInput.f & INPUT.brake) !== 0;

    // Item boxes, coins, bananas, your item and coins: all from the server
    const w = o.takeWorld();
    if (w) this.powerUps.applyState(w.bm, w.cm, w.bn);
    this.powerUps.setRacerView(0, o.item, o.coins);

    // Positions and standings: decided by the server
    this.board = o.order.map((sid) => {
      const r = this.sidMap.get(sid);
      const fin = o.finishInfo(sid);
      return {
        name: r ? r.name : '?', isPlayer: r?.isPlayer ?? false, finished: fin.finished, time: fin.time,
        color: r ? r.color : 0xffffff, dnf: o.over && !fin.finished,
      };
    });
    this.place = o.place;

    // Sounds
    const pev = me.physics.takeEvents();
    if (pev.jumped) this.audio.play('jump');
    if (pev.landed) this.audio.play('land');
    if (pev.wallHit) this.audio.play('hit');
    if (pev.driftBoost > 0) this.audio.play('boost');
    for (const e of o.takeMyEvents()) {
      const item = itemFromCode(e[2]);
      switch (e[0]) {
        case 0: this.audio.play('pickup'); break;
        case 5: this.audio.play('coin'); break;
        case 2: this.audio.play('spin'); break;
        case 3: this.audio.play('zap'); break;
        case 4: this.audio.play('pop'); break;
        case 1:
          if (item === 'banana') this.audio.play('drop');
          else if (item === 'shield') this.audio.play('shield');
          else if (item === 'magnet') this.audio.play('magnet');
          else if (item === 'nitro' || item === 'lightning') this.audio.play('boost');
          break;
      }
    }
    const count = Math.ceil(o.countdownLeft);
    if (o.phase === 'countdown' && count !== this.lastCount && count <= 3) { this.lastCount = count; this.audio.play('beep'); }
    if (this.lastPhase === 'countdown' && o.phase === 'racing') this.audio.play('go');
    if (this.lastPhase === 'racing' && o.phase === 'finished') { this.audio.play('win'); this.awardOnline(o); }
    this.lastPhase = o.phase;
    if (o.lapTimes.length > this.lastLaps) {
      this.lastLaps = o.lapTimes.length;
      if (o.phase !== 'finished') this.audio.play('lap');
    }
  }

  /** Copies another racer's smoothed server state onto its kart so the normal drawing code works. */
  private applyRemote(r: Racer, v: RemoteView): void {
    const p = r.physics;
    p.position.set(v.x, v.y, v.z);
    p.yaw = v.yaw;
    p.slip = 0;
    p.spinAngle = v.spin;
    p.speed = v.speed;
    p.steer = v.steer;
    p.vy = v.vy;
    const fl = v.flags;
    p.airborne = (fl & SNAP.airborne) !== 0;
    p.drifting = (fl & SNAP.drifting) !== 0;
    p.driftDir = (fl & SNAP.driftRight) !== 0 ? 1 : -1;
    p.nitroActive = (fl & SNAP.nitro) !== 0;
    p.boostTimer = (fl & SNAP.boosting) !== 0 && !p.nitroActive ? 1 : 0;
    p.shield = (fl & SNAP.shield) !== 0 ? 1 : 0;
    r.controls.throttle = (fl & SNAP.throttle) !== 0;
    r.controls.brake = (fl & SNAP.brake) !== 0;
  }

  // ---------------------------------------------------------------- fullscreen + messages

  private isFullscreen(): boolean {
    const d = document as Document & { webkitFullscreenElement?: Element | null };
    return !!(document.fullscreenElement || d.webkitFullscreenElement);
  }

  private canFullscreen(): boolean {
    const d = document as Document & { webkitFullscreenEnabled?: boolean };
    const e = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
    return !!(document.fullscreenEnabled || d.webkitFullscreenEnabled) && !!(e.requestFullscreen || e.webkitRequestFullscreen);
  }

  private toggleFullscreen(): void {
    if (!this.canFullscreen()) {
      this.showToast('Fullscreen is not available in this browser. On iPhone: Share → Add to Home Screen.', 7000);
      return;
    }
    const d = document as Document & { webkitExitFullscreen?: () => void };
    const e = document.documentElement as HTMLElement & { webkitRequestFullscreen?: (o?: unknown) => void };
    if (this.isFullscreen()) {
      if (document.exitFullscreen) void document.exitFullscreen();
      else d.webkitExitFullscreen?.();
      return;
    }
    const result = e.requestFullscreen
      ? e.requestFullscreen({ navigationUI: 'hide' })
      : (e.webkitRequestFullscreen?.(), Promise.resolve());
    Promise.resolve(result)
      .then(() => {
        const o = screen.orientation as ScreenOrientation & { lock?: (t: string) => Promise<void> };
        try { void o.lock?.('landscape')?.catch(() => undefined); } catch { /* not allowed on this device */ }
      })
      .catch(() => this.showToast('Could not start fullscreen on this device.', 4000));
  }

  private showToast(text: string, ms: number): void {
    const el = document.getElementById('toast')!;
    el.textContent = text;
    el.classList.remove('hidden');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => el.classList.add('hidden'), ms);
  }

  // ---------------------------------------------------------------- racers

  private makeRacer(id: number, name: string, color: number, spec: KartSpec, detail: 'high' | 'low'): Racer {
    const model = new KartModel(spec, detail);
    this.scene.add(model.root);
    return {
      id, sid: id, name, isPlayer: id === 0, color,
      physics: new KartPhysics(), model, controls: newControls(), visual: newVisual(), ai: null,
    };
  }

  /** Creates the player and the CPU karts (call again when the CPU count changes). */
  private buildRacers(): void {
    for (const r of this.racers) {
      this.scene.remove(r.model.root);
      r.model.dispose();
    }
    this.racers = [];
    const player = this.playerSpec();
    this.racers.push(this.makeRacer(0, 'You', player.bodyColor, player, 'high'));
    for (let i = 1; i <= this.activeCpu(); i++) {
      const pers = PERSONALITIES[(i - 1) % PERSONALITIES.length];
      const spec: KartSpec = {
        style: KART_DESIGNS[i % KART_DESIGNS.length].style,
        bodyColor: CPU_COLORS[(i - 1) % CPU_COLORS.length],
        accentColor: CPU_ACCENTS[(i - 1) % CPU_ACCENTS.length],
        flame: (i * 3) % FLAMES.length,
      };
      this.racers.push(this.makeRacer(i, pers.name, spec.bodyColor, spec, QUALITIES[this.quality].kartDetail));
    }
    this.physicsList = this.racers.map((r) => r.physics);
    this.indices = this.racers.map(() => 0);
    this.board = this.racers.map((r) => ({ name: r.name, isPlayer: r.isPlayer, finished: false, time: 0, color: r.color }));
  }

  /** How many CPU karts are on the track: a few behind the menu, none in a time trial. */
  private activeCpu(): number {
    if (this.demo) return DEMO_CPU;
    return this.raceMode === 'trial' ? 0 : this.cpuCount;
  }

  /** The kart and paint you have equipped in the garage. */
  private playerSpec(): KartSpec {
    return kartSpec(this.profile.data.kart, this.profile.data.paint, this.profile.data.flame);
  }

  /** Puts the equipped kart on the track (after the garage or a reset). */
  private applyLook(notifyLobby: boolean): void {
    if (notifyLobby) this.lobby.setKart(this.profile.data.kart);
    if (this.onlineRacing) return;
    const old = this.racers[0];
    if (!old) return;
    const spec = this.playerSpec();
    this.scene.remove(old.model.root);
    old.model.dispose();
    old.model = new KartModel(spec, 'high');
    old.color = spec.bodyColor;
    this.scene.add(old.model.root);
    this.screens.refresh();
  }

  /** New drivers (with fresh memories) for the current track and difficulty. */
  private attachAI(): void {
    for (const r of this.racers) {
      if (r.isPlayer && !this.demo) continue;          // behind the menu even your kart is driven by the computer
      const pers = PERSONALITIES[(r.id + PERSONALITIES.length - 1) % PERSONALITIES.length];
      r.ai = new AIController(this.track, this.difficulty, pers, mulberry32((Math.random() * 1e9) | 0));
    }
  }

  // ---------------------------------------------------------------- track + race

  /** Builds a track, swaps it in and applies its colours, music and weather. */
  private loadTrack(index: number, first = false, online = false): void {
    if (this.track) {
      this.scene.remove(this.track.group);
      this.track.dispose();
    }
    if (this.ambient) {
      this.scene.remove(this.ambient.points);
      this.ambient.dispose();
      this.ambient = null;
    }
    this.trackIndex = index;
    this.def = TRACKS[index];
    this.track = new Track(this.def, QUALITIES[this.quality].density);
    this.scene.add(this.track.group);
    if (this.powerUps) { this.scene.remove(this.powerUps.group); this.powerUps.dispose(); }
    this.powerUps = new PowerUpSystem(this.track);
    this.powerUps.aiSkill = this.aiItemSkill();
    this.powerUps.group.visible = this.raceMode !== 'trial';     // a time trial has no items or coins
    this.scene.add(this.powerUps.group);
    if (this.sky) { this.scene.remove(this.sky.group); this.sky.dispose(); }
    this.sky = new Sky(this.def.theme.skyTop, this.def.theme.sky, this.def.theme.sunColor, this.def.theme.sunDisc);
    this.scene.add(this.sky.group);

    const th = this.def.theme;
    (this.scene.background as THREE.Color).setHex(th.sky);
    const fog = this.scene.fog as THREE.Fog;
    fog.color.setHex(th.sky);
    const view = QUALITIES[this.quality].viewScale;
    fog.near = th.fogNear * view;
    fog.far = th.fogFar * view;
    this.hemi.color.setHex(th.hemiSky);
    this.hemi.groundColor.setHex(th.hemiGround);
    this.hemi.intensity = th.hemiIntensity;
    this.sun.color.setHex(th.sunColor);
    this.sun.intensity = th.sunIntensity;

    if (this.def.falling !== 'none') {
      this.ambient = new Ambient(this.def.falling, QUALITIES[this.quality].weather);
      this.scene.add(this.ambient.points);
    }

    const laps = this.lapsOverride ?? this.def.laps;
    if (this.race) this.race.setTrack(this.track, laps);
    else this.race = new RaceManager(this.track, laps);

    if (!online) {
      if (this.racers.length === 0) this.buildRacers();
      this.attachAI();
    }

    this.audio.setTrackAudio(this.def.music, this.def.ambience);
    if (!first && !online) { this.restart(); this.syncMenu(); }
  }

  /** Puts everyone on the starting grid and starts the countdown. */
  private restart(): void {
    const n = this.track.sampleCount;
    const s = this.track.getStart();
    const total = this.racers.length;

    // Grid slots: two karts per row. The player starts a few places back.
    const playerSlot = Math.min(total - 1, 3);
    let next = 0;
    this.racers.forEach((r) => {
      let slot: number;
      if (r.isPlayer) slot = playerSlot;
      else { if (next === playerSlot) next++; slot = next++; }
      const row = Math.floor(slot / 2);
      const side = slot % 2 === 0 ? -1 : 1;
      const idx = (s.index - row * 2 + n) % n;
      const c = this.track.centers[idx], right = this.track.rights[idx], t = this.track.tangents[idx];
      this.tmpPos.set(c.x + right.x * side * 3.2, c.y + right.y * side * 3.2, c.z + right.z * side * 3.2);
      r.physics.reset(this.tmpPos, Math.atan2(t.x, t.z), idx);
      r.controls = newControls();
    });
    this.attachAI();
    this.indices = this.racers.map((r) => r.physics.trackIndex);
    this.race.reset(this.indices);
    this.order = this.racers.map((_, i) => i);
    this.powerUps.reset(this.racers.length);
    this.hud.hideResults();
    this.lastCount = 4;
    this.lastLaps = 0;
    this.lastPhase = 'countdown';
    this.boardTimer = 0;
    this.racers.forEach((r) => this.syncKart(r));
    const p = this.racers[0].physics;
    this.cameraRig.snap(this.cameraTarget(), p.yaw);
    this.accumulator = 0;
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // One "unit" for all on-screen buttons: smaller on short screens, bigger on big ones.
    const u = Math.max(0.6, Math.min(1.5, Math.min(h / 360, w / 760)));
    document.documentElement.style.setProperty('--u', u.toFixed(3) + 'px');
  }

  // ---------------------------------------------------------------- main loop

  private loop = (now: number): void => {
    requestAnimationFrame(this.loop);
    const dt = Math.min((now - this.lastTime) / 1000, 0.1); // clamp after tab switches
    this.lastTime = now;

    if (this.input.consumeMenu()) {
      if (this.lobby.isOpen) this.lobby.close();
      else if (this.menu.isOpen) this.menu.close();
      else if (this.view === 'race') this.openMenu();
      else if (this.screens.current !== 'main') this.screens.show('main');
    }
    const racing = this.view === 'race';
    // The race only pauses in solo play; an online race keeps running behind the menus.
    const paused = (this.menu.isOpen || this.lobby.isOpen) && !this.onlineRacing;
    if (this.input.consumeItem() && !paused && racing) { this.itemRequested = true; if (this.online) this.itemHold = 8; }
    if (this.input.consumeRestart() && racing) {
      if (this.onlineRacing) this.showToast('Online race: use the lobby to start another race.', 3000);
      else if (this.champ) this.showToast('Championship: use the menu (Esc) to restart this race.', 3000);
      else this.restart();
    }
    if (this.input.consumeMute()) this.audio.toggleMute();
    this.input.consumeKart();          // K is not used any more: karts are chosen in the garage
    if (this.input.consumeRespawn() && racing) {
      if (this.online) this.showToast('Reset is not available in online races.', 2500);
      else if (this.race.phase === 'racing') this.racers[0].physics.respawn(this.track);
    }
    const tk = this.input.consumeTrackKey();
    if (tk >= 0 && tk < TRACKS.length && tk !== this.trackIndex && racing && this.raceMode === 'quick') {
      this.setup.track = tk;
      this.persistSetup();
      this.loadTrack(tk);
    }

    this.emotes.setActive(this.lobby.inRoom);       // the 💬 button only exists inside an online room

    if (this.view === 'garage') {         // the kart turntable: nothing races
      this.garageFrame(dt);
      return;
    }

    const online = this.online;
    if (online) {
      this.onlineFrame(online, dt);
    } else {
      // Fixed-step physics: same result on a 30 fps phone and a 144 Hz monitor.
      if (paused) this.accumulator = 0;
      else this.accumulator += dt;
      while (this.accumulator >= PHYSICS_STEP) {
        this.fixedUpdate(PHYSICS_STEP);
        this.accumulator -= PHYSICS_STEP;
      }
      this.handleEvents(dt);
    }
    const rawDt = dt;
    const dt2 = paused ? 0 : dt;       // everything below freezes while the menu is open

    for (const r of this.racers) {
      this.syncKart(r);
      const p = r.physics, v = r.visual;
      v.speed = p.speed; v.steer = p.steer;
      v.throttle = r.controls.throttle; v.braking = r.controls.brake;
      v.drifting = p.drifting; v.driftDir = p.driftDir;
      v.boosting = p.boosting;
      v.boostColor = p.nitroActive ? NITRO_FLAME : DRIFT_FLAME;
      v.nitroActive = p.nitroActive;
      v.airborne = p.airborne; v.vy = p.vy; v.shield = p.shield > 0;
      r.model.update(dt2, v);
    }

    const me = this.racers[0].physics;
    this.track.update(dt2);
    this.powerUps.updateVisuals(dt2);
    if (this.sky) this.sky.follow(this.camera.position);
    if (!paused) this.emitEffects();
    this.particles.update(dt2);
    if (this.ambient) this.ambient.update(dt2, this.camera.position);
    this.audio.update(paused || this.demo
      ? { speed: 0, drifting: false, nitroActive: false }
      : { speed: me.speed, drifting: me.drifting && !me.airborne, nitroActive: me.nitroActive });

    if (this.demo && !paused && this.race.phase === 'finished') {      // the demo race ended: start another one on the next track
      this.demoTimer += dt;
      if (this.demoTimer > 4) this.nextDemo();
    } else if (!this.demo) this.demoTimer = 0;

    this.cameraRig.update(dt2, this.cameraTarget(), me.yaw, me.speed);
    this.updateSun();
    if (!online) this.refreshBoard(dt2);
    const inRace = this.view === 'race';
    const held = this.powerUps.item(0);
    const status = [me.shield > 0 ? `🛡️ ${Math.ceil(me.shield)}s` : '', me.magnet > 0 ? `🧲 ${Math.ceil(me.magnet)}s` : ''].filter(Boolean).join('\n');
    if (inRace) this.hud.setPowerUps(held ? POWERUPS[held].icon : '', held ? POWERUPS[held].name : '', this.powerUps.coinCount(0), status);
    if (this.showFps && inRace) {
      this.fpsFrames++;
      this.fpsTime += rawDt;
      if (this.fpsTime >= 0.5) {
        this.hud.setFps(`${Math.round(this.fpsFrames / this.fpsTime)} FPS · ${QUALITIES[this.quality].label}`);
        this.fpsFrames = 0;
        this.fpsTime = 0;
      }
    }
    if (inRace) this.hud.update(this.raceView, Math.abs(me.speed) * 3, {
      nitro: me.nitro, nitroActive: me.nitroActive, drifting: me.drifting,
      driftLevel: me.driftLevel, boosting: me.boosting,
    }, this.board, this.place);
    this.renderer.render(this.scene, this.camera);
  };

  private fixedUpdate(dt: number): void {
    const race = this.race;
    const started = race.phase !== 'countdown';
    const prog = race.racers;

    // Finished karts become pass-through so they never block the others
    this.racers.forEach((r, i) => { r.physics.ghost = prog[i]?.finished ?? false; });

    // Player
    const demo = this.demo;
    const racing = race.phase === 'racing';
    const player = this.racers[0];
    const c = player.controls;
    if (!demo) {                 // behind the menu the player's kart is driven by an AI, like the others
    c.throttle = racing && this.input.throttle;
    c.brake = racing && this.input.brake;
    c.steer = racing ? this.input.steer : 0;
    c.drift = racing && this.input.drift;
    c.nitro = racing && this.input.nitro;
    c.jump = racing && this.input.jump;
    c.autoStop = race.phase === 'finished';
    }

    // CPU drivers
    const playerSamples = prog[0]?.samples ?? 0;
    for (let i = demo ? 0 : 1; i < this.racers.length; i++) {
      const r = this.racers[i];
      const cc = r.controls;
      if (!started) {
        cc.throttle = cc.brake = cc.drift = cc.nitro = cc.jump = cc.autoStop = false; cc.steer = 0;
      } else if (prog[i]?.finished) {
        cc.throttle = cc.brake = cc.drift = cc.nitro = cc.jump = false; cc.steer = 0; cc.autoStop = true;
      } else if (r.ai) {
        this.others.length = 0;
        for (const o of this.racers) if (o !== r && !o.physics.ghost) this.others.push(o.physics);
        r.ai.update(dt, r.physics, this.others, demo ? 0 : playerSamples - (prog[i]?.samples ?? 0), cc, this.powerUps.hazards);
        this.powerUps.aiThink(i, dt, this.physicsList, this.order, r.ai.straightAhead, r.ai.hazardAhead);
        if (r.ai.wantsRespawn) { r.ai.wantsRespawn = false; r.physics.respawn(this.track); }
      }
    }

    if (this.itemRequested) {
      if (racing && this.raceMode !== 'trial') this.powerUps.use(0, this.physicsList, this.order);
      this.itemRequested = false;
    }

    for (const r of this.racers) r.physics.step(dt, r.controls, this.track);
    if (resolveKartCollisions(this.physicsList) > 5) this.bump = true;

    if (this.raceMode !== 'trial') this.powerUps.update(dt, this.physicsList, this.order);

    for (let i = 0; i < this.racers.length; i++) this.indices[i] = this.racers[i].physics.trackIndex;
    race.update(dt, this.indices);
  }

  /** Plays sounds for things that happened this frame. */
  private handleEvents(dt: number): void {
    if (this.demo) {                    // the menu demo is silent apart from the music
      for (const r of this.racers) r.physics.takeEvents();
      this.powerUps.takeEvents();
      this.bump = false;
      this.lastPhase = this.race.phase;
      this.lastLaps = this.race.lapTimes.length;
      return;
    }
    const ev = this.racers[0].physics.takeEvents();
    if (ev.jumped) this.audio.play('jump');
    if (ev.landed) this.audio.play('land');
    if (ev.wallHit) this.audio.play('hit');
    if (ev.driftBoost > 0) this.audio.play('boost');
    for (let i = 1; i < this.racers.length; i++) this.racers[i].physics.takeEvents();   // keep their event lists empty

    for (const e of this.powerUps.takeEvents()) {
      if (e.racer !== 0) continue;                 // only the player's own power-up sounds
      switch (e.kind) {
        case 'pickup': this.audio.play('pickup'); break;
        case 'coin': this.audio.play('coin'); break;
        case 'trapHit': this.audio.play('spin'); break;
        case 'zap': this.audio.play('zap'); break;
        case 'shieldPop': this.audio.play('pop'); break;
        case 'use':
          if (e.item === 'banana') this.audio.play('drop');
          else if (e.item === 'shield') this.audio.play('shield');
          else if (e.item === 'magnet') this.audio.play('magnet');
          else if (e.item === 'nitro' || e.item === 'lightning') this.audio.play('boost');
          break;
      }
    }

    this.bumpCooldown = Math.max(0, this.bumpCooldown - dt);
    if (this.bump && this.bumpCooldown <= 0) { this.audio.play('hit'); this.bumpCooldown = 0.4; }
    this.bump = false;

    const r = this.race;
    if (r.phase === 'countdown') {
      const c = Math.ceil(r.countdownLeft);
      if (c !== this.lastCount) { this.lastCount = c; this.audio.play('beep'); }
    }
    if (this.lastPhase === 'countdown' && r.phase === 'racing') this.audio.play('go');
    if (this.lastPhase === 'racing' && r.phase === 'finished') this.onSoloFinished();
    this.lastPhase = r.phase;

    if (r.lapTimes.length > this.lastLaps) {
      this.lastLaps = r.lapTimes.length;
      this.audio.play(r.phase === 'finished' ? 'win' : 'lap');
    }
  }

  /** Works out the live ranking a few times per second. */
  private refreshBoard(dt: number): void {
    this.boardTimer -= dt;
    if (this.boardTimer > 0) return;
    this.boardTimer = 0.15;
    const order = this.race.ranking();
    this.order = order;
    this.board = order.map((id) => {
      const r = this.racers[id];
      const prog = this.race.racers[id];
      return { name: r.name, isPlayer: r.isPlayer, finished: prog.finished, time: prog.finishTime, color: r.color };
    });
    this.place = order.indexOf(0) + 1;
  }

  // ---------------------------------------------------------------- screens, modes and rewards

  /** The full-screen menus decide what is drawn behind them: the garage turntable or the demo race. */
  private onScreen(id: ScreenId): void {
    if (id === 'none') return;
    this.setView(id === 'garage' ? 'garage' : 'menu');
  }

  private setView(v: View): void {
    if (v === this.view) return;
    const prev = this.view;
    this.view = v;
    if (prev === 'garage') this.leaveGarage();
    this.hud.setVisible(v === 'race');
    this.hud.suppressResults = v !== 'race';
    if (v !== 'race') this.hud.hideResults();
    if (v === 'garage') this.enterGarage();
    else if (v === 'menu' && prev === 'race') this.startDemo();
  }

  /** A fresh demo race for behind the main menu. */
  private startDemo(): void {
    this.raceMode = 'quick';
    this.champ = null;
    this.lapsOverride = null;
    this.demoTimer = 0;
    this.buildRacers();
    this.loadTrack((this.trackIndex + 1) % TRACKS.length);
  }

  private nextDemo(): void {
    this.demoTimer = 0;
    this.loadTrack((this.trackIndex + 1) % TRACKS.length);
  }

  /** Quick Race, Time Trial or Championship, from the setup screen. */
  private startSolo(s: SetupState): void {
    this.input.releaseAll();
    this.setup = { ...s };
    this.persistSetup();
    this.raceMode = s.mode;
    this.cpuCount = s.cpu;
    this.difficulty = (DIFFICULTIES as string[]).includes(s.difficulty) ? (s.difficulty as Difficulty) : 'normal';
    this.lapsOverride = s.mode === 'champ' ? CUP_LAPS : null;
    this.champ = null;
    if (s.mode === 'champ') {
      const n = Math.min(s.cupLength, TRACKS.length);
      this.champ = { tracks: Array.from({ length: n }, (_, k) => (s.track + k) % TRACKS.length), round: 0, points: [], placeSum: [] };
    }
    this.screens.show('none');
    this.setView('race');
    this.buildRacers();
    if (this.champ) {
      this.champ.points = this.racers.map(() => 0);
      this.champ.placeSum = this.racers.map(() => 0);
    }
    this.loadTrack(s.track);                 // builds the track and starts the countdown
    if (this.champ) this.showToast(`Championship · race 1/${this.champ.tracks.length} · ${TRACKS[s.track].name}`, 3500);
    else if (s.mode === 'trial') {
      const best = this.profile.bestLap(s.track);
      this.showToast(best === null ? 'Time Trial: set your first lap time!' : `Time Trial: your best lap is ${formatTime(best)}`, 3500);
    }
    this.syncMenu();
  }

  /** Back to the main menu from a race (or from the pause menu / results). */
  private quitToMenu(): void {
    this.input.releaseAll();
    this.menu.close();
    this.lobby.close();
    if (this.onlineRacing) { this.lobby.leaveRoom(); this.endOnline(); }
    this.setView('menu');
    this.champ = null;
    this.raceMode = 'quick';
    this.screens.show('main');
  }

  private nextCupRace(): void {
    const c = this.champ;
    if (!c) return;
    if (c.round >= c.tracks.length - 1) { this.quitToMenu(); return; }
    c.round++;
    this.hud.hideResults();
    this.loadTrack(c.tracks[c.round]);
    this.showToast(`Championship · race ${c.round + 1}/${c.tracks.length} · ${TRACKS[c.tracks[c.round]].name}`, 3500);
  }

  /** Racer numbers in championship order: most points first, then the better finishing places. */
  private cupRank(): number[] {
    const c = this.champ!;
    return c.points.map((_, i) => i).sort((a, b) => c.points[b] - c.points[a] || c.placeSum[a] - c.placeSum[b] || a - b);
  }

  /** The player crossed the line in a solo race: points, XP, coins and the results card. */
  private onSoloFinished(): void {
    const order = this.race.ranking();
    const place = order.indexOf(0) + 1;
    const mode: RaceMode = this.raceMode === 'online' ? 'quick' : this.raceMode;
    const c = this.champ;
    let final = false;
    let cupPlace: number | undefined;
    if (c && mode === 'champ') {
      order.forEach((id, k) => { c.points[id] += CUP_POINTS[Math.min(k, CUP_POINTS.length - 1)]; c.placeSum[id] += k + 1; });
      final = c.round >= c.tracks.length - 1;
      if (final) cupPlace = this.cupRank().indexOf(0) + 1;
    }
    const reward = this.profile.award({
      mode, place, racers: this.racers.length, coinsCollected: this.powerUps.coinCount(0),
      laps: this.race.totalLaps, bestLap: this.race.bestLap, track: this.trackIndex, cupPlace,
    });
    this.hud.setResultView({
      title: mode === 'trial' ? 'Time trial done!' : place === 1 ? '🏆 1st place!' : `Finish! ${ordinal(place)}`,
      again: mode !== 'champ', againLabel: 'Race again',
      next: c && mode === 'champ' ? (final ? 'Finish cup' : 'Next race ▶') : null,
      rewardsHtml: this.rewardHtml(reward),
      champHtml: c && mode === 'champ' ? this.champHtml(final) : '',
    });
  }

  /** Online: the server decided your place. Rewards are still saved only in this browser. */
  private awardOnline(o: OnlineRace): void {
    const place = o.place;
    const reward = this.profile.award({
      mode: 'online', place, racers: Math.max(1, o.order.length), coinsCollected: o.coins,
      laps: o.totalLaps, bestLap: o.bestLap, track: this.trackIndex,
    });
    this.hud.setResultView({
      title: place === 1 ? '🏆 1st place!' : `Finish! ${ordinal(place)}`,
      again: true, againLabel: 'Back to lobby', next: null, rewardsHtml: this.rewardHtml(reward), champHtml: '',
    });
  }

  private rewardHtml(r: Reward): string {
    this.profile.takeNewBadges();                     // the results card shows them, so no extra pop-up later
    const parts = [`<div class="gain"><span>+${r.xp} XP</span><span>+${r.coins} 🪙</span></div>`];
    if (r.collected > 0 || r.bonus > 0) parts.push(`<p>${r.collected} coins collected + ${r.bonus} race bonus</p>`);
    if (r.levelAfter > r.levelBefore) parts.push(`<div class="lvl">⭐ Level ${r.levelAfter}!</div>`);
    for (const d of r.daily) parts.push(`<p class="line">📅 ${d.text}: +${d.coins} 🪙 +${d.xp} XP</p>`);
    for (const b of r.badges) parts.push(`<p class="line">${b.icon} New badge: ${b.name} +${b.coins} 🪙</p>`);
    for (const u of r.unlocked) parts.push(`<p>🔓 Now available: ${u}</p>`);
    for (const n of r.notes) parts.push(`<p>${n}</p>`);
    return parts.join('');
  }

  private champHtml(final: boolean): string {
    const c = this.champ!;
    const rows = this.cupRank().map((id, k) => {
      const r = this.racers[id];
      return `<li class="${r.isPlayer ? 'me' : ''}"><span>${k + 1}.</span><span class="dot" style="background:#${r.color.toString(16).padStart(6, '0')}"></span>${r.name}<span class="pts">${c.points[id]} pts</span></li>`;
    }).join('');
    const title = final ? '🏆 Final standings' : `Championship · after race ${c.round + 1}/${c.tracks.length}`;
    return `<h3>${title}</h3><ol class="standings">${rows}</ol>`;
  }

  // ---------------------------------------------------------------- garage turntable

  private enterGarage(): void {
    const group = new THREE.Group();
    group.position.copy(GARAGE_POS);
    const floor = new THREE.Mesh(new THREE.CylinderGeometry(5, 5.3, 0.5, 36), toon(0xfff1b8));
    floor.position.y = -0.25;
    floor.receiveShadow = true;
    addOutline(floor, 0.1);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(4.5, 0.12, 6, 40), toon(0xff5a5f));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.03;
    group.add(floor, ring);
    this.scene.add(group);
    this.garage = { group, model: null, angle: 0.6, t: 0, k: -1, p: -1, f: -1 };
    this.camera.fov = 42;
    this.camera.updateProjectionMatrix();
    this.input.releaseAll();
  }

  private leaveGarage(): void {
    const g = this.garage;
    if (!g) return;
    this.scene.remove(g.group);
    g.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | undefined;
      if (mat && !Array.isArray(mat)) mat.dispose();
    });
    g.model?.dispose();
    this.garage = null;
    this.camera.fov = 62;
    this.camera.updateProjectionMatrix();
    const me = this.racers[0];
    if (me) this.cameraRig.snap(this.cameraTarget(), me.physics.yaw);
  }

  private garageFrame(dt: number): void {
    const g = this.garage;
    if (!g) return;
    const want = this.garageWant;
    if (g.k !== want.k || g.p !== want.p || g.f !== want.f) {           // a different kart, paint or flame was chosen
      if (g.model) { g.group.remove(g.model.root); g.model.dispose(); }
      g.model = new KartModel(kartSpec(want.k, want.p, want.f), 'high');
      g.group.add(g.model.root);
      g.k = want.k;
      g.p = want.p;
      g.f = want.f;
    }
    g.t += dt;
    const d = this.garageDemo;
    if (g.model) {
      g.angle += dt * (d.drift ? 0.25 : 0.6);
      g.model.root.rotation.y = g.angle;
      g.model.update(dt, {
        speed: d.boost ? 30 : d.drift ? 22 : 6, steer: Math.sin(g.t * 1.6) * (d.drift ? 0.9 : 0.5),
        throttle: true, braking: d.brake, drifting: d.drift, driftDir: 1, boosting: d.boost,
        boostColor: NITRO_FLAME, nitroActive: d.boost, airborne: false, vy: 0, shield: false,
      });
    }
    this.camera.position.set(GARAGE_POS.x, 4.6, GARAGE_POS.z + 12.5);
    this.camera.lookAt(GARAGE_POS.x, 1.5, GARAGE_POS.z);
    this.sun.target.position.set(GARAGE_POS.x, 0, GARAGE_POS.z);
    this.sun.position.set(GARAGE_POS.x + 30, 60, GARAGE_POS.z + 25);
    if (this.sky) this.sky.follow(this.camera.position);
    this.audio.update({ speed: 0, drifting: false, nitroActive: false });
    this.renderer.render(this.scene, this.camera);
  }

  /** Drift sparks and boost flames for the player's kart. */
  private emitEffects(): void {
    const p = this.racers[0].physics;
    const yaw = p.yaw + p.slip;
    const s = Math.sin(yaw);
    const c = Math.cos(yaw);
    const rnd = Math.random;

    if (p.drifting && !p.airborne) {
      const color = SPARK_COLORS[p.driftLevel];
      const perWheel = this.isMobile ? 1 : 2;
      for (const side of [-1, 1]) {
        for (let i = 0; i < perWheel; i++) {
          const lx = side * 1.15, lz = -1.1;
          const x = p.position.x + lx * c + lz * s;
          const z = p.position.z - lx * s + lz * c;
          const back = 2 + rnd() * 3;
          const out = 1 + rnd() * 2;
          this.particles.emit(
            x, p.position.y + 0.2, z,
            -s * back + c * side * out, 2 + rnd() * 4, -c * back - s * side * out,
            0.35 + rnd() * 0.25, color,
          );
        }
      }
    }

    if (p.boosting) {
      const st = FLAMES[this.profile.data.flame] ?? FLAMES[0];
      const nitro = p.nitroActive;
      const n = this.isMobile ? 1 : 2;
      for (let i = 0; i < n; i++) {
        const color = nitro ? flameSparkColor(st, performance.now() / 1000, rnd) : DRIFT_FLAME;
        const lx = (rnd() < 0.5 ? -0.5 : 0.5), lz = -2.2;
        const x = p.position.x + lx * c + lz * s;
        const z = p.position.z - lx * s + lz * c;
        const back = 8 + rnd() * 4;
        this.particles.emit(
          x, p.position.y + 0.85, z,
          -s * back + (rnd() - 0.5) * 2, 0.5 + rnd(), -c * back + (rnd() - 0.5) * 2,
          0.2 + rnd() * 0.2, color,
        );
        if (nitro && st.mode === 'ember') {              // Doom Fire: slow embers that drift upwards
          this.particles.emit(x, p.position.y + 0.9, z, -s * 3 + (rnd() - 0.5), 3 + rnd() * 2, -c * 3 + (rnd() - 0.5), 0.6 + rnd() * 0.4, st.core);
        } else if (nitro && st.mode === 'strobe') {      // Lightning: crackling sparks flying to the sides
          const side = rnd() < 0.5 ? -1 : 1;
          this.particles.emit(x, p.position.y + 0.9, z, -s * 4 + c * side * 6, 1 + rnd() * 2, -c * 4 - s * side * 6, 0.15 + rnd() * 0.15, 0xffffff);
        }
      }
    }
  }

  private syncKart(r: Racer): void {
    r.model.root.position.copy(r.physics.position);
    if (this.online && r.isPlayer) {          // slide the picture over smoothly after a correction from the server
      r.model.root.position.x += this.online.errX;
      r.model.root.position.z += this.online.errZ;
    }
    // The model points slightly into the turn while drifting (slip), but the kart still travels along yaw.
    r.model.root.rotation.y = r.physics.yaw + r.physics.slip + r.physics.spinAngle;
  }

  /** The camera follows the player but only partly follows jumps, so it doesn't bounce. */
  private cameraTarget(): THREE.Vector3 {
    const p = this.racers[0].physics.position;
    return this.camPos.set(p.x, p.y * 0.35, p.z);
  }

  private updateSun(): void {
    const p = this.racers[0].physics.position;
    this.sun.target.position.set(p.x, 0, p.z);
    this.sun.position.set(p.x + 40, 70, p.z + 25);
  }
}
