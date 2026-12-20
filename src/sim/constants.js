// Tunable numbers for the simulation. World units are metres; y grows downward (deeper).
// Keep this file free of DOM and audio code: the sim is tested headlessly in Node.

export const TICK = 1 / 60;               // fixed simulation step (s)

export const SOUND_SPEED = 160;           // m/s — scaled down from ~1500 so echoes are readable
export const SCOPE_RANGE = 170;           // metres from scope centre to rim
export const DEPTH_OFFSET = 7620;         // world y = 0 is this real depth (m)

export const FREQ_MIN = 10;
export const FREQ_MAX = 800;
export const FREQ_START = 60;
export const LOW_FREQ_MAX = 45;           // 10–45 Hz can be ducted by a thermocline

export const PING = {
  rays: 180,
  cooldown: 0.6,            // s between pings
  visible: 3.5,             // s a return stays on the scope after the wavefront reveals it
  step: 3,                  // ray-march step (m)
  noiseRadius: 300,         // anything within this many metres hears a ping
};

export const BELL = {
  radius: 5,
  accel: 3.2,               // m/s² of thrust
  drag: 0.65,               // per second (terminal speed ≈ accel / drag ≈ 4.9 m/s)
  restitution: 0.3,
  impactSafe: 2.2,          // m/s impacts below this only scrape
  damagePerMs: 9,           // hull % lost per m/s above impactSafe
  scrapeCooldown: 0.4,
};

export const NOISE = {      // radius (m) at which the Lure-Maw hears each source
  powered: 75,              // fans + instruments
  silent: 18,               // silent mode: life support only
  thrustPowered: 35,        // added while thrusting
  thrustSilent: 12,
  resonance: 260,           // transducer held on a tone
  clang: 170,
  scrape: 40,
  restart: 230,             // emergency scrubber restart
  crack: 420,               // bulkhead shattering
  chorus: 240,              // Chorus Crab panic
};

export const CO2 = {
  riseSilent: 1 / 70,       // full in 70 s of silent running
  fallPowered: 1 / 18,
  warn: 0.75,
};

export const BULKHEAD = {
  freq: 118.4,
  tolerance: 2.0,           // ± Hz
  holdSeconds: 2,
  range: 70,                // must be this close to drive it
  humRange: 170,            // hum audible / visible on the scope rim within this range
};

export const MAW = {
  radius: 9,
  patrolSpeed: 3.5,
  huntSpeed: 10,
  steer: 3.0,
  linger: 6,                // s spent searching where it last heard something
  minY: 420,                // it never leaves the deep cavern
};

export const PASSIVE = {    // passive hydrophone range for creature signatures
  powered: 150,
  silent: 240,
};

export const CRABS = {
  triggerRadius: 90,        // a ping this close (or any ray hitting one) panics a cluster
  chorusSeconds: 3,
  clickRange: 140,
};

export const RADIO = {
  lockWindow: 3.0,          // Hz: tune factor falls from 1 to 0 across this detune
  lockTune: 0.8,            // tune factor needed to lock (≈ ±0.6 Hz)
  lockStrength: 0.6,        // signal strength needed to lock
  searchWindow: 14,         // Hz: static gets "hotter" inside this range
  charsPerSecond: 32,
};

export const BEACON_RADIUS = 20;           // reach this close to the relay to finish Act I
