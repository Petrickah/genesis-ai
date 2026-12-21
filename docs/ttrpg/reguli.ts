// Codul regulilor Danger Room. Fiecare export poartă numele schemei din reguli.kn:
// funcția `modificator`, fațeta `Abilitate` (→ `abilitate`). Tipurile vin din
// genesis.d.ts (`genesis types`): editorul știe ce primește fiecare.
import type { Facet, Fn } from "./genesis.d.ts";

/** Modificatorul unui scor de atribut: 10 → 0, 14 → +2, 8 → -1. */
export const modificator: Fn<"modificator"> = (_ctx, scor) =>
  Math.floor((Number(scor) - 10) / 2);

/**
 * O abilitate: se folosește doar când e gata (`READY_AT`), vindecă purtătorul cu
 * `heal` (o notație de zar) și intră în cooldown `cooldown` ture.
 */
export const abilitate: Facet<"Abilitate"> = {
  async run(ctx, facet) {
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
    await facet.set("READY_AT", ctx.turn + (facet.args.cooldown ?? 1));
    return "success";
  },
  check(facet) {
    const cooldown = facet.args.cooldown ?? 1;
    if (cooldown < 1 || cooldown > 10) return "cooldown: între 1 și 10 ture";
  },
  text(facet) {
    return `Abilitatea ${facet.name}: vindecă ${String(facet.args.heal ?? "nimic")}, o dată la ${facet.args.cooldown ?? 1} ture.`;
  },
};
