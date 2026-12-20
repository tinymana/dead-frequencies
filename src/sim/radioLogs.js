// Frequency-tuned radio logs and Morse timing. The log text is placeholder story for the creative
// director to rewrite; the frequencies and mechanics are what the slice depends on.

import { RADIO } from './constants.js';
import { dist, clamp } from './geometry.js';

export const RADIO_LOGS = [
  {
    id: 'calyx',
    freq: 37.4,
    title: '37.4 Hz // DSV CALYX-4 // AUTOMATED',
    morse: 'DO NOT ANSWER',
    lines: [
      '...THIS IS DIVING BELL CALYX-4. SURFACE TENDER IS NOT ANSWERING.',
      '...THE WHOLE FLEET WENT QUIET AT 0340. ALL OF THEM. AT ONCE.',
      '...SOMETHING IS REPEATING OUR CALL SIGNS BACK TO US.',
      '...IT KNOWS OUR VOICES NOW.',
      '...IF YOU HEAR THIS SIGNAL: DO NOT ANSWER.',
    ],
  },
  {
    id: 'surveyor',
    freq: 88.1,
    title: '88.1 Hz // TENDER SURVEYOR // DISTRESS LOOP',
    morse: 'SOS',
    lines: [
      'MAYDAY MAYDAY. TENDER SURVEYOR. HULL COMPROMISED. GOING DOWN OVER THE TRENCH.',
      'WE LOWERED THE BELLS TO GET AWAY FROM THE NOISE. THE NOISE FOLLOWED.',
      'THE BULKHEAD IN THE CHUTE RINGS AT ITS OWN PITCH. MATCH IT. HOLD IT. IT WILL GIVE.',
      'WHATEVER IS BELOW HUNTS BY EAR. KILL YOUR FANS. LET THE CRABS SING FOR YOU.',
      'RELAY 7 AT THE BOTTOM STILL HAS A WORKING UPLINK.',
    ],
  },
  {
    id: 'relay',
    freq: 142.6,
    title: '142.6 Hz // RELAY 7 // DEEP UPLINK',
    morse: 'R7',
    beacon: true,
    lines: [
      'RELAY 7 ONLINE. UPLINK AVAILABLE.',
      'CARRIER BEARING SHOWN ON SCOPE RIM.',
      'NOT SURFACE FLEET. REPEATING PATTERN. LISTEN CLOSELY.',
    ],
  },
];

export const logText = (log) => log.lines.join('\n');

/** Signal strength 0..1 at the bell. Fixed logs are everywhere; the relay grows as you descend. */
export function signalStrength(log, bell, world) {
  if (!log.beacon) return 1;
  return clamp(1.1 - dist(bell.x, bell.y, world.beacon.x, world.beacon.y) / 900, 0.25, 1);
}

/** How well the dial is tuned to the log: 1 when exact, 0 at RADIO.lockWindow Hz away. */
export const tuneFactor = (freq, log) => clamp(1 - Math.abs(freq - log.freq) / RADIO.lockWindow, 0, 1);

/** "Hotter / colder" while searching: rises inside RADIO.searchWindow Hz of a log. */
export const nearness = (freq, log) => clamp(1 - Math.abs(freq - log.freq) / RADIO.searchWindow, 0, 1);

export function evaluateRadio(freq, bell, world) {
  let best = null;
  let near = 0;
  for (const log of RADIO_LOGS) {
    const tune = tuneFactor(freq, log);
    const strength = signalStrength(log, bell, world);
    const clarity = tune * strength;
    near = Math.max(near, nearness(freq, log) * strength);
    if (!best || clarity > best.clarity) best = { log, tune, strength, clarity };
  }
  const locked = best && best.tune >= RADIO.lockTune && best.strength >= RADIO.lockStrength ? best.log : null;
  return { best, near, locked };
}

const MORSE = {
  A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..', J: '.---',
  K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.', S: '...', T: '-',
  U: '..-', V: '...-', W: '.--', X: '-..-', Y: '-.--', Z: '--..',
  0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-', 5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.',
};

/** Beep timeline for a Morse message: dot = 1 unit, dash = 3, gaps 1 / 3 / 7 units. */
export function morseTimeline(text, unit = 0.085) {
  const beeps = [];
  let t = 0;
  const words = text.toUpperCase().split(/\s+/).filter(Boolean);
  words.forEach((word, wi) => {
    [...word].forEach((ch, ci) => {
      const code = MORSE[ch];
      if (!code) return;
      [...code].forEach((sym, si) => {
        const dur = (sym === '.' ? 1 : 3) * unit;
        beeps.push({ t, dur });
        t += dur;
        if (si < code.length - 1) t += unit;
      });
      if (ci < word.length - 1) t += 3 * unit;
    });
    if (wi < words.length - 1) t += 7 * unit;
  });
  return { beeps, total: t };
}
