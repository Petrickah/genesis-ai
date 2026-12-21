// 🧬(op: "SIGN_TREATY") din scenes/jerusalem_protocol.kn (docs/kn-dsl.md §7).
// Se încarcă la execuție, fără build; modificările se văd la următorul /run.
// Tipurile vin din genesis.d.ts (`genesis types`).
import type { OpCode } from "../genesis.d.ts";

const signTreaty: OpCode = async (ctx, args) => {
  await ctx.set("TREATY", args.data ?? "");
  ctx.log(`Tratat semnat cu ${String(args.target)}`);
  return "success";
};

export default signTreaty;
