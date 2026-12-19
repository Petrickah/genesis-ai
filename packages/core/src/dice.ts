// Zarurile: o notație generică, comună jocurilor (NdM, ±k, kh/kl, ! explodează, >=N
// succese, dF), și un generator cu seed. Aceeași sesiune dă aceleași aruncări: seed-ul și
// poziția generatorului se salvează odată cu ea, iar /dry aruncă pe o copie.
// Regulile unui joc (un critic, un eșec critic) se declară în workspace: 🧱(dice:) cu 🎯.

/** Starea generatorului: seed-ul sesiunii și poziția curentă. */
export interface RngState {
  seed: number;
  state: number;
}

/** mulberry32: mic, rapid și reproductibil; ajunge pentru zaruri. */
export class Rng {
  seed: number;
  state: number;

  constructor(seed = (Math.random() * 2 ** 32) >>> 0, state = seed) {
    this.seed = seed >>> 0;
    this.state = state >>> 0;
  }

  /** Un număr în [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** O față a unui zar cu `sides` fețe (1..sides). */
  die(sides: number): number {
    return 1 + Math.floor(this.next() * sides);
  }

  snapshot(): RngState {
    return { seed: this.seed, state: this.state };
  }

  restore(s: RngState): void {
    this.seed = s.seed >>> 0;
    this.state = s.state >>> 0;
  }

  /** `seed:state`, în hex, pentru fișierul sesiunii. */
  toString(): string {
    return `${this.seed.toString(16)}:${this.state.toString(16)}`;
  }

  static parse(text: string): RngState | undefined {
    const m = /^([0-9a-f]+):([0-9a-f]+)$/i.exec(text.trim());
    return m
      ? { seed: parseInt(m[1]!, 16) >>> 0, state: parseInt(m[2]!, 16) >>> 0 }
      : undefined;
  }
}

/** Un grup de zaruri din notație: `4d6kh3`, `1d10!`, `6d6>=5`, `4dF`. */
interface DiceTerm {
  kind: "dice";
  sign: 1 | -1;
  count: number;
  /** Fețele; 0 = zar Fate (-1, 0, +1). */
  sides: number;
  keep?: { high: boolean; n: number };
  explode: boolean;
  /** Numără succesele (fețele >= prag) în loc să adune. */
  success?: number;
}

interface FlatTerm {
  kind: "flat";
  sign: 1 | -1;
  value: number;
}

type Term = DiceTerm | FlatTerm;

/** O regulă pe fețe: `🎯(on: 10, then: "+1d10", label: "critic")`. */
export interface DiceRule {
  /** Fața: un număr exact sau `>=N` / `<=N`. */
  on: string | number;
  /** `+XdY` / `-XdY`: mai arunci și aduni/scazi; `reroll`: arunci din nou zarul; `keep`: doar eticheta. */
  then: string;
  label?: string;
}

/** Rezultatul unei aruncări. */
export interface DiceResult {
  notation: string;
  total: number;
  /** Fețele tuturor zarurilor, în ordine (cele adăugate de reguli, la urmă). */
  faces: number[];
  /** Etichetele regulilor care s-au aplicat (`critic`, `eșec critic`). */
  tags: string[];
  /** Pe scurt, pentru trace și prompt: „1d10: 10 → critic, +7 = 17”. */
  text: string;
  label?: string;
}

/** Notația e validă? Întoarce problema, dacă nu. */
export function checkNotation(notation: string): string | undefined {
  try {
    parseNotation(notation);
    return undefined;
  } catch (err) {
    return (err as Error).message;
  }
}

function parseNotation(notation: string): Term[] {
  const text = notation.replace(/\s+/g, "");
  if (!text) throw new Error("notație goală");
  const terms: Term[] = [];
  const re =
    /([+-]?)(?:(\d*)d(\d+|F)(?:(kh|kl)(\d+))?(!)?(?:>=(\d+))?|(\d+))/giy;
  let at = 0;
  while (at < text.length) {
    re.lastIndex = at;
    const m = re.exec(text);
    if (!m || m.index !== at || m[0] === "" || (terms.length && !m[1]))
      throw new Error(
        `nu înțeleg „${text.slice(at)}” în „${notation}” (ex.: 1d20+4, 2d6, 4d6kh3, 1d10!, 6d6>=5, 4dF)`,
      );
    const sign = m[1] === "-" ? -1 : 1;
    if (m[8] !== undefined)
      terms.push({ kind: "flat", sign, value: Number(m[8]) });
    else {
      const count = m[2] ? Number(m[2]) : 1;
      const sides = m[3]!.toUpperCase() === "F" ? 0 : Number(m[3]);
      if (count < 1 || count > 100)
        throw new Error(`între 1 și 100 de zaruri, nu ${count}`);
      if (sides !== 0 && (sides < 2 || sides > 1000))
        throw new Error(`un zar are între 2 și 1000 de fețe, nu ${sides}`);
      const term: DiceTerm = {
        kind: "dice",
        sign,
        count,
        sides,
        explode: m[6] === "!",
      };
      if (m[4]) {
        const n = Number(m[5]);
        if (n < 1 || n > count)
          throw new Error(`${m[4]}${n}: păstrezi între 1 și ${count} zaruri`);
        term.keep = { high: m[4].toLowerCase() === "kh", n };
      }
      if (m[7] !== undefined) term.success = Number(m[7]);
      terms.push(term);
    }
    at = re.lastIndex;
  }
  return terms;
}

/** O față se potrivește cu `on:`? */
function matches(face: number, on: string | number): boolean {
  if (typeof on === "number") return face === on;
  const m = /^(>=|<=|>|<)?\s*(-?\d+)$/.exec(on.trim());
  if (!m) return false;
  const n = Number(m[2]);
  switch (m[1]) {
    case ">=":
      return face >= n;
    case "<=":
      return face <= n;
    case ">":
      return face > n;
    case "<":
      return face < n;
    default:
      return face === n;
  }
}

/** O regulă e validă? Întoarce problema, dacă nu. */
export function checkRule(rule: DiceRule): string | undefined {
  if (
    typeof rule.on === "string" &&
    !/^(>=|<=|>|<)?\s*-?\d+$/.test(rule.on.trim())
  )
    return `on: "${rule.on}" (scrie o față: 10, ">=19", "<=2")`;
  if (/^[+-]/.test(rule.then)) return checkNotation(rule.then.slice(1));
  if (rule.then !== "reroll" && rule.then !== "keep")
    return `then: "${rule.then}" (scrie "+1d10", "-1d10", "reroll" sau "keep")`;
  return undefined;
}

function face(rng: Rng, sides: number): number {
  return sides === 0 ? rng.die(3) - 2 : rng.die(sides);
}

/**
 * Aruncă: notația, apoi regulile pe fețele primului grup de zaruri (o față poate porni o
 * singură regulă: prima care se potrivește).
 */
export function roll(
  rng: Rng,
  notation: string,
  rules: readonly DiceRule[] = [],
  label?: string,
): DiceResult {
  const terms = parseNotation(notation);
  const base: number[] = [];
  const extras: number[] = [];
  const tags: string[] = [];
  const notes: string[] = [];
  let total = 0;
  let first = true;
  for (const t of terms) {
    if (t.kind === "flat") {
      total += t.sign * t.value;
      continue;
    }
    let dice: number[] = [];
    for (let i = 0; i < t.count; i++) {
      let f = face(rng, t.sides);
      dice.push(f);
      // explodează: o față maximă mai aruncă un zar (cel mult 20, ca să nu fie la nesfârșit)
      for (let n = 0; t.explode && t.sides > 1 && f === t.sides && n < 20; n++)
        dice.push((f = face(rng, t.sides)));
    }
    if (first && rules.length) {
      first = false;
      const extra: number[] = [];
      dice = dice.map((f) => {
        const rule = rules.find((r) => matches(f, r.on));
        if (!rule) return f;
        if (rule.label) tags.push(rule.label);
        if (rule.then === "reroll") {
          const again = face(rng, t.sides);
          notes.push(`${f} → ${rule.label ?? "din nou"}: ${again}`);
          return again;
        }
        if (/^[+-]/.test(rule.then)) {
          const sign = rule.then[0] === "-" ? -1 : 1;
          const more = roll(rng, rule.then.slice(1));
          extra.push(sign * more.total);
          extras.push(...more.faces);
          notes.push(
            `${f} → ${rule.label ?? "încă"}, ${sign < 0 ? "-" : "+"}${more.total}`,
          );
        } else notes.push(`${f} → ${rule.label ?? "păstrat"}`);
        return f;
      });
      total += extra.reduce((a, b) => a + b, 0);
    } else first = false;
    base.push(...dice);
    let kept = dice;
    if (t.keep) {
      const sorted = [...dice].sort((a, b) => (t.keep!.high ? b - a : a - b));
      kept = sorted.slice(0, t.keep.n);
    }
    const value =
      t.success !== undefined
        ? kept.filter((f) => f >= t.success!).length
        : kept.reduce((a, b) => a + b, 0);
    total += t.sign * value;
  }
  const faces = [...base, ...extras];
  const shown =
    faces.length > 12
      ? `${faces.slice(0, 12).join(", ")}, …`
      : faces.join(", ");
  const text = `${label ? `${label}: ` : ""}${notation}${shown ? `: ${shown}` : ""}${notes.length ? ` (${notes.join("; ")})` : ""} = ${total}`;
  return {
    notation,
    total,
    faces,
    tags,
    text,
    ...(label !== undefined && { label }),
  };
}
