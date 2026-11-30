// evolve.mjs
// Evolutionary Psychoacoustic Bass Breeder (Golden Sub-Bass Rule + Laptop Speaker Harmonics).
import { pathToFileURL } from "node:url";

function makeRng(seed = 0xBA552026) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296.0;
  };
}

export function renderBassGenome(genome, sr = 32728, durSec = 0.25, f0 = 55.0) {
  const N = Math.floor(sr * durSec);
  const pcm = new Float32Array(N);
  let p1 = 0, p2 = 0, lp = 0;
  const alpha = Math.min(0.95, (2 * Math.PI * genome.cutoffHz) / sr);
  for (let i = 0; i < N; i++) {
    const env = Math.exp(-i / (sr * genome.decaySec));
    const mod = Math.sin(2 * Math.PI * p2) * genome.fmIndex * env;
    let sig = Math.sin(2 * Math.PI * p1 + mod);
    sig = Math.tanh(sig * genome.drive) * (1 - genome.asym) + Math.tanh((sig + 0.18) * genome.drive) * genome.asym;
    lp += alpha * (sig - lp);
    pcm[i] = lp * env;
    p1 = (p1 + f0 / sr) % 1.0;
    p2 = (p2 + (f0 * genome.modRatio) / sr) % 1.0;
  }
  return pcm;
}

function goertzelPower(pcm, sr, targetHz) {
  const N = pcm.length;
  const k = Math.round((N * targetHz) / sr);
  const w = (2 * Math.PI * k) / N;
  const coeff = 2 * Math.cos(w);
  let s0 = 0, s1 = 0, s2 = 0;
  for (let i = 0; i < N; i++) {
    s0 = pcm[i] + coeff * s1 - s2;
    s2 = s1; s1 = s0;
  }
  return (s1 * s1 + s2 * s2 - coeff * s1 * s2) / (N * N);
}

export function scoreBassPsychoacoustics(pcm, sr = 32728, f0 = 55.0) {
  const subFund = goertzelPower(pcm, sr, f0);
  const subMud  = goertzelPower(pcm, sr, f0 * 1.5) + goertzelPower(pcm, sr, 185) + goertzelPower(pcm, sr, 240);
  const midGrowl = goertzelPower(pcm, sr, f0 * 3) + goertzelPower(pcm, sr, f0 * 4) +
                   goertzelPower(pcm, sr, f0 * 6) + goertzelPower(pcm, sr, f0 * 8);
  let peak = 1e-9, sumSq = 0;
  for (let i = 0; i < pcm.length; i++) {
    const a = Math.abs(pcm[i]);
    if (a > peak) peak = a;
    sumSq += pcm[i] * pcm[i];
  }
  const crestDb = 20 * Math.log10(peak / Math.sqrt(sumSq / pcm.length + 1e-12));
  const crestPenalty = Math.abs(crestDb - 7.5) * 0.04;
  return (subFund * 28.0) + (midGrowl * 45.0) - (subMud * 60.0) - crestPenalty;
}

export function breedBassPatches({ generations = 25, popSize = 24, seed = 20261126 } = {}) {
  const rand = makeRng(seed);
  const randomGenome = () => ({
    modRatio: [1, 2, 3, 4][Math.floor(rand() * 4)],
    fmIndex: 0.3 + rand() * 3.5,
    drive: 1.0 + rand() * 4.5,
    asym: rand() * 0.45,
    cutoffHz: 180 + rand() * 2400,
    decaySec: 0.09 + rand() * 0.25
  });

  let pop = Array.from({ length: popSize }, randomGenome);
  for (let g = 0; g < generations; g++) {
    const scored = pop.map((genome) => ({
      genome,
      score: scoreBassPsychoacoustics(renderBassGenome(genome))
    })).sort((a, b) => b.score - a.score);

    const elites = scored.slice(0, 6).map((s) => s.genome);
    const nextPop = [...elites];
    while (nextPop.length < popSize) {
      const pA = elites[Math.floor(rand() * elites.length)];
      const pB = elites[Math.floor(rand() * elites.length)];
      nextPop.push({
        modRatio: rand() < 0.2 ? [1, 2, 3, 4][Math.floor(rand() * 4)] : pA.modRatio,
        fmIndex: Math.max(0.1, (pA.fmIndex + pB.fmIndex) * 0.5 + (rand() - 0.5) * 0.4),
        drive: Math.max(1.0, (pA.drive + pB.drive) * 0.5 + (rand() - 0.5) * 0.5),
        asym: Math.min(0.6, Math.max(0, pA.asym + (rand() - 0.5) * 0.08)),
        cutoffHz: Math.min(4000, Math.max(120, (pA.cutoffHz + pB.cutoffHz) * 0.5 + (rand() - 0.5) * 220)),
        decaySec: Math.min(0.5, Math.max(0.06, pB.decaySec + (rand() - 0.5) * 0.03))
      });
    }
    pop = nextPop;
  }
  return pop.slice(0, 4).map((genome) => ({
    genome,
    fitness: Number(scoreBassPsychoacoustics(renderBassGenome(genome)).toFixed(4))
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const winners = breedBassPatches({ generations: 20, popSize: 20 });
  console.log("Top 4 Evolved Golden-Sub Bass Patches:", JSON.stringify(winners, null, 2));
}
