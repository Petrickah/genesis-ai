import type { ConceptDecl, PaperDecl } from "@genesis/kn-dsl";
import { Glossary } from "./glossary.ts";

/** Un habitat = o temă: colecție de concepte și white papers, indexată de un glosar. */
export class Habitat {
  readonly name: string;
  readonly dir: string;
  readonly concepts = new Map<string, ConceptDecl>();
  readonly papers = new Map<string, PaperDecl>();
  private cachedGlossary: Glossary | null = null;

  constructor(name: string, dir: string) {
    this.name = name;
    this.dir = dir;
  }

  add(decl: ConceptDecl | PaperDecl): void {
    if (decl.kind === "concept") this.concepts.set(decl.name, decl);
    else this.papers.set(decl.name, decl);
    this.cachedGlossary = null;
  }

  get glossary(): Glossary {
    this.cachedGlossary ??= new Glossary(this.concepts.values());
    return this.cachedGlossary;
  }
}
