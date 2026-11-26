// Sounds for facilitation, synthesised with WebAudio (no audio files):
// - `chime()`: a gentle two-note bell when the timer ends (sine partials
//   with a soft attack and a long exponential decay, quiet by default).
// - `focusSound`: an optional calm bed for silent work: filtered brown
//   noise (like distant air) under a slow, quiet open-fifth drone whose
//   loudness breathes every ~12 s. Off by default; fades in and out.
let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  try {
    if (!ctx) {
      const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!C) return null;
      ctx = new C();
    }
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function bell(c: AudioContext, at: number, freq: number, gain: number) {
  const out = c.createGain();
  out.gain.setValueAtTime(0, at);
  out.gain.linearRampToValueAtTime(gain, at + 0.012);
  out.gain.exponentialRampToValueAtTime(0.0001, at + 2.6);
  out.connect(c.destination);
  // Partials of a soft bell: fundamental, octave, a quiet twelfth.
  for (const [mult, g] of [
    [1, 1],
    [2, 0.28],
    [3, 0.08],
  ] as const) {
    const o = c.createOscillator();
    const pg = c.createGain();
    o.type = "sine";
    o.frequency.value = freq * mult;
    pg.gain.value = g;
    o.connect(pg).connect(out);
    o.start(at);
    o.stop(at + 2.7);
  }
}

/** Gentle end-of-time chime (G5 → C5). Returns false when audio is unavailable. */
export function chime(volume = 0.16): boolean {
  const c = audio();
  if (!c) return false;
  const t = c.currentTime + 0.02;
  bell(c, t, 783.99, volume);
  bell(c, t + 0.38, 523.25, volume * 0.9);
  return true;
}

interface Bed {
  stop: () => void;
}
let bed: Bed | null = null;

function brownNoise(c: AudioContext): AudioBuffer {
  const len = c.sampleRate * 4;
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.02 * white) / 1.02;
    d[i] = last * 3.5;
  }
  return buf;
}

export const focusSound = {
  get on() {
    return !!bed;
  },
  start(volume = 0.05): boolean {
    if (bed) return true;
    const c = audio();
    if (!c) return false;
    const master = c.createGain();
    const now = c.currentTime;
    master.gain.setValueAtTime(0, now);
    master.gain.linearRampToValueAtTime(volume, now + 2.5);
    master.connect(c.destination);

    const noise = c.createBufferSource();
    noise.buffer = brownNoise(c);
    noise.loop = true;
    const lp = c.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 420;
    const ng = c.createGain();
    ng.gain.value = 0.55;
    noise.connect(lp).connect(ng).connect(master);
    noise.start();

    // A quiet open fifth (A2, E3, A3) that breathes slowly.
    const drone = c.createGain();
    drone.gain.value = 0.22;
    const lfo = c.createOscillator();
    const lfoGain = c.createGain();
    lfo.frequency.value = 1 / 12;
    lfoGain.gain.value = 0.12;
    lfo.connect(lfoGain).connect(drone.gain);
    lfo.start();
    const oscs = [110, 164.81, 220].map((f, i) => {
      const o = c.createOscillator();
      o.type = i === 1 ? "triangle" : "sine";
      o.frequency.value = f;
      o.detune.value = (i - 1) * 3;
      o.connect(drone);
      o.start();
      return o;
    });
    const dl = c.createBiquadFilter();
    dl.type = "lowpass";
    dl.frequency.value = 900;
    drone.connect(dl).connect(master);

    bed = {
      stop: () => {
        const t = c.currentTime;
        master.gain.cancelScheduledValues(t);
        master.gain.setValueAtTime(master.gain.value, t);
        master.gain.linearRampToValueAtTime(0, t + 1.2);
        window.setTimeout(() => {
          for (const o of [...oscs, lfo]) o.stop();
          noise.stop();
          master.disconnect();
        }, 1300);
      },
    };
    return true;
  },
  stop() {
    bed?.stop();
    bed = null;
  },
};
