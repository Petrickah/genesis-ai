// KN-DSL v0.1 (`🧬 agent X { ... }`). Temporar: runtime-ul o folosește până
// trece pe v0.2, apoi acest dosar se șterge.
export * from "./ast.ts";
export { KnSyntaxError } from "../grammar.ts";
export { GRAMMAR_PATH, loadGrammar, parse } from "./parser.ts";
export {
  KEYWORD_EMOJI,
  printDeclaration,
  printNode,
  printProgram,
  printValue,
} from "./printer.ts";
