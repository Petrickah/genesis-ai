# GenesisAI

Consolă AI multi-agent, colaborativă, inspirată de era Krakoa (X-Men, Jonathan Hickman).
Utilizatorul aduce informație; agenții o organizează pe **habitate** (teme), indexate de un
**glosar**, și propun soluții. Agenții și datele se scriu în **Krakoa Nexus DSL (KN-DSL)**.

## Pornire rapidă

```sh
pnpm install
cp .env.example .env     # opțional: OPENROUTER_API_KEY (fără ea rulează cu un LLM mock)
pnpm dev                 # creează ./workspace din examples/krakoa și deschide consola
```

Comanda `genesis` global: `cd packages/cli && pnpm link --global`, apoi `genesis init` într-un
dosar gol și `genesis` pentru a porni consola.

| Script           | Ce face                                     |
| ---------------- | ------------------------------------------- |
| `pnpm dev`       | consola pe `./workspace` (ignorat de git)   |
| `pnpm test`      | teste (`node --test`)                       |
| `pnpm typecheck` | `tsc` (fără emit — Node rulează TS direct)  |
| `pnpm lint`      | eslint                                      |
| `pnpm format`    | prettier                                    |

## Structură

```text
packages/
  kn-dsl/   @genesis/kn-dsl   lexer, parser, AST, printer — fără dependențe
  core/     @genesis/core     workspace, habitate, glosar, behavior tree, LLM (OpenRouter / mock)
  cli/      @genesis/cli      comanda `genesis` (REPL)
examples/krakoa/              workspace demo
```

Un **workspace** (dosarul în care rulezi `genesis`):

```text
agents/              🧬 agenți
habitats/<temă>/     💡 concepte și 📄 white papers
.env                 opțional
```

## KN-DSL pe scurt

Fiecare comandă începe cu un emoji și/sau un cuvânt cheie (`🔀 select`, `🔀` și `select`
sunt echivalente).

| Emoji | Cuvânt cheie | Rol                                             |
| ----- | ------------ | ----------------------------------------------- |
| 💡    | `concept`    | informație atomică                              |
| 📄    | `paper`      | fișă care leagă concepte                        |
| 🧬    | `agent`      | persona + comportament                          |
| 📜    | `persona`    | promptul de sistem al agentului                 |
| 🔀    | `select`     | rulează copiii până la primul succes            |
| ➡️    | `sequence`   | rulează copiii, se oprește la primul eșec       |
| ❓    | `when`       | condiție: `input ~ "regex"`, `input has 💡id`   |
| ⚡    | `do`         | acțiune: `ask "..."`, `say "..."`, `recall 💡id` |

```kn
💡 concept krakoa {
  @aliases "insula vie"
  """Krakoa este o insulă-mutant vie."""
}

🧬 agent Cypher {
  @model "openai/gpt-4o-mini"
  📜 persona """Ești Cypher, mutantul care înțelege orice limbaj."""

  🔀 select {
    ➡️ sequence {
      ❓ input has 💡krakoa
      ⚡ recall 💡krakoa
      ⚡ ask "Explică folosind contextul."
    }
    ⚡ ask "Răspunde la cererea utilizatorului."
  }
}
```

Alte elemente: atribute `@nume valoare, valoare`, text multi-linie `"""..."""`, comentarii `#`,
referințe `💡id` / `📄id` / `🧬Nume` (emoji lipit de nume).

## Consola

`/help`, `/habitats`, `/habitat <nume>`, `/agents`, `/agent <nume>`, `/concepts`, `/papers`,
`/glossary`, `/parse <fișier>`, `/trace`, `/reload`, `/exit`. Orice alt text merge la agentul activ.
