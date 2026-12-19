// Codul regulilor Danger Room. Fiecare export poartă numele schemei din reguli.kn:
// funcția `modificator`, fațeta `Abilitate` (→ `abilitate`).

/** Modificatorul unui scor de atribut: 10 → 0, 14 → +2, 8 → -1. */
export function modificator(_ctx: unknown, scor: number): number {
  return Math.floor((Number(scor) - 10) / 2);
}

type Value = string | number | boolean | Value[] | undefined;

interface Facet {
  name: string;
  args: Record<string, Value>;
  owner: string | undefined;
  get(key: string): Value;
  set(key: string, value: Value): Promise<void>;
}

interface Ctx {
  turn: number;
  get(key: string, owner?: string): Value;
  set(key: string, value: Value, owner?: string): Promise<void>;
  roll(notation: string, label?: string): number | undefined;
  mechanic(text: string): void;
}

/**
 * O abilitate: se folosește doar când e gata (`READY_AT`), vindecă purtătorul cu
 * `heal` (o notație de zar) și intră în cooldown `cooldown` ture.
 */
export const abilitate = {
  async run(ctx: Ctx, facet: Facet) {
    const ready = Number(facet.get("READY_AT") ?? 0);
    if (ctx.turn < ready) {
      ctx.mechanic(
        `${facet.name}: nu e gata (mai are ${ready - ctx.turn} ture)`,
      );
      return "failure";
    }
    const who = facet.owner?.split("::")[0];
    if (who && facet.args.heal) {
      const hp = Number(ctx.get("HP", who) ?? 0);
      const max = Number(ctx.get("HP_MAX", who) ?? hp);
      const healed =
        ctx.roll(String(facet.args.heal), facet.name.toLowerCase()) ?? 0;
      await ctx.set("HP", Math.min(max, hp + healed), who);
    }
    await facet.set("READY_AT", ctx.turn + Number(facet.args.cooldown ?? 1));
    return "success";
  },
  check(facet: { args: Record<string, Value> }) {
    const cooldown = Number(facet.args.cooldown ?? 1);
    if (cooldown < 1 || cooldown > 10) return "cooldown: între 1 și 10 ture";
  },
  text(facet: { name: string; args: Record<string, Value> }) {
    return `Abilitatea ${facet.name}: vindecă ${facet.args.heal ?? "nimic"}, o dată la ${facet.args.cooldown ?? 1} ture.`;
  },
};
