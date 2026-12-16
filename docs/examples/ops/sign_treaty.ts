// 🧬(op: "SIGN_TREATY") din scenes/jerusalem_protocol.kn (docs/kn-dsl.md §7).
// Se încarcă la execuție, fără build; modificările se văd la următorul /run.
interface OpContext {
  set(key: string, value: unknown, owner?: string): Promise<void>;
  log(text: string): void;
}

export default async function (ctx: OpContext, args: Record<string, unknown>) {
  await ctx.set("TREATY", args.data);
  ctx.log(`Tratat semnat cu ${String(args.target)}`);
  return "success";
}
