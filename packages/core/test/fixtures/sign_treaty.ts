// Operația 🧬(op: "SIGN_TREATY") din docs/kn-dsl.md §7, folosită de teste:
// se copiază în ops/ al unui workspace temporar.
interface Ctx {
  set(key: string, value: unknown): Promise<void>;
  log(text: string): void;
}

export default async function (ctx: Ctx, args: Record<string, unknown>) {
  await ctx.set("TREATY", args.data);
  ctx.log(`Tratat semnat cu ${String(args.target)}`);
  return "success";
}
