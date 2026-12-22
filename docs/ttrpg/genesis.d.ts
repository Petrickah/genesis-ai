// genesis.d.ts — tipurile pentru codul .ts al acestui workspace.
// Scris de `genesis types` (sau `/types` în consolă) din schemele 🧱 și din API-ul
// GenesisAI. Nu-l edita: se rescrie. `genesis check` spune când a rămas în urmă.
//
//   import type { Facet, Fn, OpContext } from "./genesis.d.ts";

// ── API-ul GenesisAI ─────────────────────────────────────────────────

/** O valoare în KN la rulare: text, număr, boolean sau listă. O referință `@ID` e textul id-ului. */
export type StateValue = string | number | boolean | StateValue[];

/** Cum se termină un pas: `failure` oprește ramura (afară de `optional: true`). */
export type Status = "success" | "failure";

/** Cât de mult e un text despre o descriere (ca `≈`), între 0 și 1. */
export interface Match {
  score: number;
  /** De ce (pe scurt), pentru `/dry` și `/trace`. */
  why?: string;
}

/**
 * Ce primește codul la rulare: o operație `🧬`, o fațetă (`run`), o funcție sau un zar.
 * `W`, `L` și `E` sunt workspace-ul, LLM-ul și o expresie KN: în workspace rămân opace.
 */
export interface OpContextApi<W = unknown, L = unknown, E = unknown> {
  /** Cheia agentului care rulează (sau a 📄-ului, în afara unui agent). */
  self: string | null;
  workspace: W;
  /** O variabilă `📌` (implicit a lui `self`). */
  get(key: string, owner?: string): StateValue | undefined;
  /** Schimbă o variabilă `📌` (implicit a lui `self`). */
  set(key: string, value: StateValue, owner?: string): Promise<void>;
  /**
   * Aduce o intrare în contextul mesajelor următoare. `@SCENE` aduce scena,
   * `@JOURNAL` ultimele `limit` intrări din jurnalul sesiunii. `label` e scopul ei, în
   * titlul secțiunii din prompt („Policy: Fundamental Laws”).
   */
  recall(id: string, limit?: number, label?: string): boolean;
  /** Id-urile intrărilor pe care glosarul le găsește în text (opțional, doar din `scope`). */
  find(text: string, scope?: string): string[];
  /**
   * Judecă după sens, ca `≈`, într-un singur apel la clasificator: cât de mult e
   * textul despre fiecare descriere. Dacă clasificatorul nu răspunde, toate scorurile sunt 0.
   */
  judge(
    text: string,
    descriptions: string[],
    mode?: "route" | "recall",
  ): Promise<Match[]>;
  /** `📡`: câmpurile din `payload` devin `@EVENT::@CHEIE` și `Date.event.cheie`. */
  emit(
    event: string,
    listener?: string,
    payload?: Record<string, StateValue>,
  ): Promise<void>;
  /**
   * Ca `emit`, dar biletele (`💬(type: "Note")`) scrise ca răspuns le primește codul,
   * nu destinatarul lor: nu se mai afișează și nu intră în `Date.notes`.
   */
  ask(
    event: string,
    listener?: string,
    payload?: Record<string, StateValue>,
  ): Promise<{ from: string; text: string }[]>;
  /** Un mesaj către utilizator, cu textul exact (fără LLM). */
  say(text: string): void;
  /** Mesajul curent (`@INPUT`). */
  input: string;
  /** Ultimele `n` intrări din jurnalul capitolului curent, ca text. */
  recent(n: number): string[];
  /** Atributul operației, neevaluat (de ex. lanțul `@X::@CÂMP` din `target:`). */
  expr(key: string): E | undefined;
  /**
   * Aduce în context doar un membru (`@X::@CÂMP`): un câmp, o coloană sau o fațetă, cu
   * titlul intrării în față. `false` dacă membrul nu există.
   */
  recallMember(ref: string[]): boolean;
  /** LLM-ul runtime-ului și modelul implicit (pentru codul care îl cheamă singur). */
  llm: L;
  model: string;
  /** O linie în `/trace`. */
  log(text: string): void;
  /** Tura (`@TURN`). */
  turn: number;
  /** Aruncă zaruri (notația generică), ca `roll()`: în trace, în jurnal și în fapte. */
  roll(notation: string, label?: string): number | undefined;
  /** O față a unui zar, din generatorul cu seed (într-un zar `🧱(dice:)`, intră în aruncare). */
  die(sides: number): number;
  /** O fațetă, după lanț (`@X::@UTILITY`): atributele, datele și starea ei. */
  facet(ref: string): FacetHandle | undefined;
  /** Un fapt pentru LLM, în `Date.mechanics` (ca o aruncare sau o schimbare). */
  mechanic(text: string): void;
}

/** `ctx`, așa cum îl vede codul din workspace. */
export type OpContext = OpContextApi;

/**
 * Forma unei fațete: atributele (`args`), elementele listei dintre `[ ]` (`data`) și
 * fațetele cu schemă din corpul ei (`facets`, după numele schemei în camelCase).
 * `genesis types` scrie câte una pentru fiecare `🧱(facet:)` din workspace.
 */
export interface FacetShape {
  args: object;
  data: unknown;
  facets: object;
}

/** O fațetă fără schemă cunoscută: orice atribut, orice fațetă. */
export interface AnyFacet {
  args: Record<string, StateValue | undefined>;
  data: StateValue;
  facets: Record<string, AnyFacet>;
}

/**
 * O fațetă scrisă în `.kn`, cum o văd `check` și `text` (la încărcare, fără rulare):
 * o referință e textul `"@ID"`, iar o expresie (`@X + 1`) lipsește din `args`.
 */
export interface FacetView<S extends FacetShape = AnyFacet> {
  emoji: string;
  /** Numele, ca după `::@` (`UTILITY`; pentru o fațetă cu schemă fără `name:`, numele schemei). */
  name: string;
  args: S["args"];
  data: S["data"][];
  /** Linia din fișier. */
  line?: number;
  /** Fațetele cu schemă din corpul ei (prima de fiecare fel). */
  facets: {
    [K in keyof S["facets"]]?: S["facets"][K] extends FacetShape
      ? FacetView<S["facets"][K]>
      : never;
  };
}

/**
 * O fațetă la rulare (`run(ctx, facet)`): atributele evaluate (o referință e id-ul, fără
 * `@`), plus starea ei (`📌` din schema fațetei).
 */
export interface FacetHandle<S extends FacetShape = AnyFacet> {
  emoji: string;
  name: string;
  args: S["args"];
  data: S["data"][];
  facets: {
    [K in keyof S["facets"]]?: S["facets"][K] extends FacetShape
      ? FacetHandle<S["facets"][K]>
      : never;
  };
  /** Cheia stării ei (`X::UTILITY`), dacă e într-o intrare cu id. */
  owner: string | undefined;
  /** Un câmp de stare (din schema ei: `📌` în `🧱 facet:`). */
  get(key: string): StateValue | undefined;
  set(key: string, value: StateValue): Promise<void>;
}

/**
 * Cum se termină un pas scris în cod: `"failure"` sau `false` = eșec, orice altceva (și
 * nimic) = reușită. Textul liber e acceptat ca TypeScript să nu-l lărgească la `string`
 * într-o funcție `async`.
 */
export type StepResult = Status | (string & {}) | boolean | void;

/** Ce face o fațetă când e chemată (`➡️ @X::@FAȚETA`). */
export type FacetRun<S extends FacetShape = AnyFacet> = (
  ctx: OpContext,
  facet: FacetHandle<S>,
) => StepResult | Promise<StepResult>;

/**
 * Codul unei fațete: doar funcția (ce face), sau un obiect cu `run`, `check` (verificări
 * proprii la încărcare: textul fiecărei probleme) și `text` (cum apare fațeta în prompt).
 */
export type FacetCode<S extends FacetShape = AnyFacet> =
  | FacetRun<S>
  | {
      run?: FacetRun<S>;
      check?(facet: FacetView<S>): string | string[] | void;
      text?(facet: FacetView<S>): string | void;
    };

/** Rezultatul unui zar din cod: totalul, fețele și etichetele (`@ROLL::@CRITIC`). */
export interface DiceResult {
  total: number;
  faces?: number[];
  tags?: string[];
}

/** O funcție din expresii (`🧱(function:)`): sincronă, primește argumentele în ordine. */
export type FunctionCode<P extends unknown[] = StateValue[]> = (
  ctx: OpContext,
  ...args: P
) => StateValue;

/** Un zar (`🧱(dice:, file:)`): fețele vin din `ctx.die(fețe)`. */
export type DiceCode<P extends unknown[] = StateValue[]> = (
  ctx: OpContext,
  ...args: P
) => number | DiceResult;

/** O operație `🧬(op: "NUME")`: atributele evaluate, fără `op`. */
export type OpCode<A extends object = Record<string, StateValue>> = (
  ctx: OpContext,
  args: A,
) => StepResult | Promise<StepResult>;

// ── Din schemele 🧱 ale workspace-ului ───────────────────────────────

/**
 * 🩺 Abilitate — O abilitate cu cooldown: se folosește doar când e gata.
 * Codul: reguli.ts
 */
export interface AbilitateFacet {
  args: {
    /** numele abilității */
    type: StateValue;
    /** cât vindecă, ca notație de zar */
    heal?: StateValue;
    /** câte ture până se poate folosi din nou */
    cooldown?: number;
    /** Id-ul fațetei, dacă are. */
    id?: string;
  };
  data: StateValue;
  facets: Record<string, never>;
}

/** ⚔️ Atac — Un atac: bonusul la aruncare și daunele, ca notație de zar. */
export interface AtacFacet {
  args: {
    /** numele atacului */
    attack: StateValue;
    /** se adaugă la d20 */
    bonus?: number;
    /** daunele, de exemplu 1d8+2 */
    damage: StateValue;
    /** Id-ul fațetei, dacă are. */
    id?: string;
  };
  data: StateValue;
  facets: Record<string, never>;
}

/** Fațetele cu schemă, după numele din `🧱(facet: …)`. */
export interface Facets {
  Abilitate: AbilitateFacet;
  Atac: AtacFacet;
}

/** Codul unei fațete: `export const abilitate: Facet<"Abilitate"> = { run, check, text }`. */
export type Facet<N extends keyof Facets> = FacetCode<Facets[N]>;

/** Funcțiile `🧱(function:)`, cu parametrii în ordine. */
export interface Functions {
  /** Modificatorul unui scor de atribut: (scor - 10) / 2, rotunjit în jos. */
  modificator: [scor?: number];
}

/** O funcție: `export const modificator: Fn<"modificator"> = (ctx, scor) => …`. */
export type Fn<N extends keyof Functions> = FunctionCode<Functions[N]>;

/** Zarurile `🧱(dice:)`, cu parametrii în ordine. */
export interface Dice {
  /** Aruncarea de bază: 1d20 + modificator, contra clasei de armură (CA). */
  d20: [label?: string];
}

/** Un zar: `export const verificare: Die<"verificare"> = (ctx) => ({ total: ctx.die(10) })`. */
export type Die<N extends keyof Dice> = DiceCode<Dice[N]>;

/** Operațiile `🧱(op:)`, cu atributele lor. */
export interface Ops {}

/** O operație: `export const signTreaty: Op<"SIGN_TREATY"> = async (ctx, args) => …`. */
export type Op<N extends keyof Ops> = OpCode<Ops[N]>;
