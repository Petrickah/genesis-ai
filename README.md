# GenesisAI

Consolă AI multi-agent, colaborativă, inspirată de era Krakoa (X-Men, Jonathan Hickman).
Utilizatorul aduce informație; agenții o organizează pe **habitate** (teme), indexate de un
**glosar**, și propun soluții. Agenții și datele se scriu în **Krakoa Nexus DSL (KN-DSL)**.

## Pornire rapidă

```sh
pnpm install
cp .env.example .env     # opțional: OPENROUTER_API_KEY (fără ea rulează cu un LLM mock)
pnpm dev                 # creează ./workspace din docs/examples și deschide consola
```

Comanda `genesis` global: `pnpm link:global` (o singură dată). Pune o legătură în
`~/.local/bin` (sau în dosarul dat ca argument) către `packages/cli/src/main.ts`; Node rulează
TypeScript-ul direct, deci modificările din repo se văd imediat. `pnpm link:global --remove` o
scoate. (pnpm 12 nu mai are `pnpm link --global`: `pnpm link` doar adaugă o dependență locală.)
Apoi `genesis` merge din orice dosar; workspace-ul îl alege așa:

1. `genesis -w <dosar>`, dacă îl dai;
2. dosarul curent sau un părinte al lui care are `index.kn`;
3. variabila `GENESIS_HOME`;
4. workspace-ul „acasă”, ales cu `genesis home <dosar>` (în `~/.config/genesis/config.json`).

`genesis init` face un workspace nou în dosarul curent, din exemple; `genesis --help` arată
comenzile. `genesis check [fișier.kn | dosar]` verifică programele fără LLM (sintaxă, legături,
atribute, parametri) și iese cu cod 1 dacă găsește erori; `--hints` arată și sugestiile. `genesis inventory <dosar>` face un tabel cu
notițele dintr-un vault vechi (ce e funcționalitate, ce e conținut, dubluri, ce exclude
`.genesisignore`), tot fără LLM; `genesis gather <sursă>` le adună în habitate
după un plan pe care îl editezi (`--go` mută, fără să scrie peste nimic). `genesis split <fișier.md | dosar>`
face din notițe `.md` schelete `.kn` alături, fără LLM: un `📄` legat de fișier, frontmatter-ul mutat
în KN și un `🧠` pe fiecare secțiune (`--dry` doar arată; vezi `docs/kn-dsl.md`, „Din notițe vechi”). Cheia din `.env` se citește din workspace, apoi din rădăcina repo-ului.

| Script             | Ce face                                    |
| ------------------ | ------------------------------------------ |
| `pnpm dev`         | consola pe `./workspace` (ignorat de git)  |
| `pnpm link:global` | comanda `genesis` din orice dosar          |
| `pnpm test`        | teste (`node --test`)                      |
| `pnpm typecheck`   | `tsc` (fără emit — Node rulează TS direct) |
| `pnpm lint`        | eslint                                     |
| `pnpm format`      | prettier                                   |

## Structură

```text
packages/
  kn-dsl/   @genesis/kn-dsl   gramatica Peggy (grammar/kn.peggy), AST, printer
  core/     @genesis/core     workspace, habitate, glosar, behavior tree, prompt, LLM
  cli/      @genesis/cli      comanda `genesis` (REPL) și `genesis check`
  vscode/   genesis-kn        extensia VS Code: culori, verificări, completare (language server)
docs/
  kn-dsl.md                   specificația limbajului
  examples/                   workspace de exemple (folosit și de `pnpm dev` și `genesis init`)
  ttrpg/                      un joc de rol jucabil: „Danger Room”, sistem d20 original
```

**Limbajul se extinde din workspace.** Un workspace își declară singur vocabularul, fără să
atingi `packages/`:

- fațete noi, cu atribute, valori permise și sens pentru agent (`🧱(facet:)`);
- operații, funcții pentru expresii și sisteme de zaruri (`🧱(op:)`, `🧱(function:)`,
  `🧱(dice:)`);
- cod TypeScript pentru ce nu se scrie declarativ (`file: "reguli.ts"`);
- modele moștenibile pentru orice entitate (`template: true`).

Extensia VS Code completează și verifică tot ce declară workspace-ul. Dovada e
[`docs/ttrpg/`](docs/ttrpg/), un joc de luptă jucat din consolă (`genesis -w docs/ttrpg`):
zarurile (cu seed), HP-ul și cooldown-urile le decide harness-ul, iar agentul GM doar
povestește. Ghidul e în [`docs/kn-dsl.md`](docs/kn-dsl.md), §12.

Un **workspace** e un dosar cu un `index.kn`. GenesisAI pornește de la el și urmează legăturile
`file:`: un `.kn` sau un dosar se importă, un `.md` e conținutul intrării care îl leagă.

```text
index.kn             📄 indexul: punctul de pornire
agents/*.kn          👤 agenți (oriunde, dacă sunt legați din index)
habitat-x/index.kn   📄 indexul unei teme: intrări 🧠 / 📑 cu chei 🔑 pentru glosar
habitat-x/notes/*.md conținutul intrărilor
ops/<nume>.ts        operații 🧬 proprii, în TypeScript
archive/             referințe care nu se încarcă (/index nu le propune)
.env                 opțional
```

## Editorul (VS Code)

Extensia din `packages/vscode` colorează fișierele `.kn` și le verifică la tastare, cu aceleași
probleme ca `genesis check`. Completează comenzile după cuvinte (`write` → `🧬(op: "WRITE", ...)`),
id-urile după `@`, membrii după `@X::@`, iar atributele în `( )`. Hover și Ctrl+click duc la
declarații.

```sh
pnpm --filter genesis-kn package
code --install-extension packages/vscode/genesis-kn.vsix
```

## KN-DSL pe scurt

Specificația completă: [docs/kn-dsl.md](docs/kn-dsl.md), cu un
[ghid pas cu pas](docs/kn-dsl.md#11-ghid-un-program-de-la-zero) la final. Fiecare comandă are aceeași formă:
`[➡️] EMOJI(atribute) [ date ] { corp }`. Fără `➡️`, comanda descrie; cu `➡️`, e un pas.

```kn
➡️ 👤(agent: "Cypher", id: @GEN_AGT_CYPHER, model: "openai/gpt-6-luna") {
    🔑[ @Limbaj, @Traducere ]
    🧩(stance: "Analitic") [ "Concis", "Răspunde în română" ]

    🔀(on: "INPUT") {
        ⚓️(condition: @INPUT has @KRK_CON_KRAKOA) {
            🧬(op: "RECALL", target: @KRK_CON_KRAKOA)
            💬(type: "Reply", to: @USER) {
                📝[ "Explică folosind conceptele din context." ]
            }
        }
        ⚓️ {
            💬(type: "Reply", to: @USER)
        }
    }
}
```

LLM-ul nu vede niciodată sintaxa KN: primește un prompt descriptiv, construit din identitatea
agentului (`/prompt` îl arată).

## Extinderea limbajului

Sintaxa e definită în [packages/kn-dsl/grammar/kn.peggy](packages/kn-dsl/grammar/kn.peggy).
Parserul se generează din gramatică la pornire și din nou la `/reload`. Poți edita gramatica
cu consola deschisă: dacă are o eroare, rămâne activă versiunea anterioară.

- **Fațetă nouă** (orice emoji în afara nucleului): nu cere cod. Apare în prompt în forma
  generică; un șablon mai frumos se adaugă în
  [packages/core/src/prompt.ts](packages/core/src/prompt.ts).
- **Operație nouă** `🧬(op: "X")`: `ops/x.ts` în workspace, sau în `ops` din
  [packages/core/src/runtime.ts](packages/core/src/runtime.ts).
- **Comandă de nucleu nouă**: execuția ei în `Runtime.step` din `runtime.ts`.

Ca un nume de regulă să nu ascundă locul exact al erorii, dă nume (`Emoji "emoji"`) doar
regulilor mici, nu celor mari ca `Node` sau `Command`.

## Consola

| Comandă                                                             | Ce face                                                                                                                             |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `/agents`, `/agent <nume>`                                          | agenții; schimbă agentul activ                                                                                                      |
| `/joc [nume \| -]`                                                  | cine scrie: un jucător (`👤(player:)`, fișa lui e `@PLAYER`); `Kurt: …` schimbă jucătorul pentru mesaj și după                      |
| `/habitats`, `/habitat`                                             | habitatele; schimbă habitatul activ                                                                                                 |
| `/entries`, `/glossary`                                             | intrările și glosarul habitatului activ                                                                                             |
| `/run <@id> [text]`                                                 | rulează o scenă, un fragment sau un agent; textul de după e `@INPUT`                                                                |
| `/state`                                                            | variabilele 📌                                                                                                                      |
| `/journal [n]`                                                      | ce s-a întâmplat în sesiune: replici, stări, evenimente                                                                             |
| `/chapter [titlu]`                                                  | începe un capitol nou în sesiune (fără titlu: capitolele)                                                                           |
| `/session [save [nume] \| load <nume> \| scene [capitol\|subiect]]` | salvează sesiunea, reia una (într-un capitol nou) sau compilează capitolul curent într-o scenă                                      |
| `@agent text`, `Agent, text`                                        | trimite doar acest mesaj altui agent decât cel activ                                                                                |
| `/trace`                                                            | arată drumul prin behavior tree                                                                                                     |
| `/prompt`                                                           | ce s-a trimis la LLM ultima dată                                                                                                    |
| `/cost [reset]`                                                     | ce a consumat sesiunea: apeluri, tokeni și cost, pe scop (agent, bilet, triere…) și model                                           |
| `/types`                                                            | scrie `genesis.d.ts`: tipurile pentru codul `.ts` al workspace-ului (ce primesc fațetele, funcțiile, operațiile)                    |
| `/music [n \| stop]`                                                | cântecele din `music/`; `/music 1` îl cântă pe cel mai nou, `/music stop` oprește playerul                                          |
| `/dry <mesaj>`, `/dry run <@id>`                                    | simulează fără LLM: drumul, ce s-ar schimba, promptul fiecărui agent                                                                |
| `/explică <nume\|@id>`                                              | cum e alcătuit un agent, fără să ruleze: fișa (proprie sau din template), ce ignoră moștenirea, ramurile, /run                      |
| `/programe`                                                         | tot ce rulează (mesele, protocoalele, fragmentele) și de unde e chemat fiecare                                                      |
| `/card <fișier.md\|dosar>… [--to <dosar>]`                          | triază notițe vechi (agent, concept, protocol sau balast) și scrie ciorne .kn în `drafts/`; pentru ce există deja, doar ce lipsește. O fișă „Subject Report” (metadate, lore, profil psihologic, …) devine direct programul unui agent, fără LLM: agentul, ca cei existenți, și biblioteca lui (abilități, constrângeri) |
| `/card merge <ciornă\|dosar>`                                       | pune completările în fișele existente, marcate `+ /card`                                                                            |
| `/amintiri [caută\|accept\|respinge\|redenumește\|șterge]`          | memoria pe termen lung: ciornele propuse la salvarea sesiunii, căutarea după sens, întreținerea amintirilor                         |
| `/index [add <fișier.md\|.kn>…]`                                    | fișierele nelegate; leagă un .kn de index.kn sau indexează un .md                                                                   |
| `/split <fișier.md\|dosar>… [--dry] [--strip]`                      | schelete .kn din notițe .md, fără LLM: un 📄 pe notiță, un 🧠 pe secțiune                                                           |
| `/parse <fișier> [json]`                                            | arborele unui .kn sau forma lui JSON                                                                                                |
| `/reload`, `/exit`                                                  | reîncarcă gramatica și workspace-ul; ieșire                                                                                         |

Orice alt text merge la agentul activ, ca eveniment `INPUT`.

## Model local (Ollama, LM Studio…)

Orice server compatibil OpenAI merge în locul OpenRouter; nimic nu mai pleacă din calculator.
În `.env`:

```sh
GENESIS_LLM_URL=http://localhost:11434/v1   # Ollama; LM Studio: http://localhost:1234/v1
GENESIS_LLM_MODEL=qwen3:14b                 # forțat pentru toți agenții
```

`GENESIS_LLM_MODEL` înlocuiește și `model:` din fișele agenților (un model de pe OpenRouter nu
există local). Cât de bine se descurcă un model local se măsoară cu `pnpm eval`, la fel ca
pentru OpenRouter.

Condițiile `≈` (potrivire după sens) pot merge la alt model decât agenții, de exemplu unul mic,
local, ca trierea să nu coste:

```sh
GENESIS_TRIAGE_URL=http://localhost:11434/v1   # opțional; altfel, același provider ca agenții
GENESIS_TRIAGE_MODEL=qwen2.5:7b
```

Sau un model de decizie de pe OpenRouter (Decisions API): primește mesajul și câte o întrebare
da/nu pe descriere, răspunde cu probabilitatea lui „da” și se plătește doar intrarea. Folosește
aceeași `OPENROUTER_API_KEY` (sau `GENESIS_TRIAGE_KEY`); agenții vorbesc tot prin modelul lor.

```sh
GENESIS_TRIAGE_DECISIONS=liquid/d1.3
```

`pnpm eval:triere --model …` măsoară cât de bine nimerește un model de chat, iar
`pnpm eval:triere --decisions liquid/d1.3` unul de decizie (cu tokenii și costul). Modelele
gratuite (`:free`) pot refuza apeluri oricând: bune pentru comparat, nu pentru folosit zilnic.

## Cântece

Un `💬(format: "song")` cere agentului un cântec (titlu, stil, strofe, refren), iar un model de
muzică de pe OpenRouter îl cântă: implicit `google/lyria-4` (~$0.10 un cântec), cu aceeași
`OPENROUTER_API_KEY`. Consola afișează versurile, salvează MP3-ul (și versurile, în `.md`) în
`music/` și îl pornește cu un player:

```sh
GENESIS_MUSIC_MODEL=google/lyria-3-clip-preview   # opțional: clipuri scurte, ~$0.04
GENESIS_MUSIC=off                                 # doar versurile, fără model de muzică
GENESIS_PLAYER="mpv --no-video"                   # playerul; {file} = fișierul, altfel la sfârșit
GENESIS_PLAYER=off                                # doar salvează
```

Playerul implicit e `afplay` pe macOS (cântă în consolă), aplicația implicită pe Windows
(`start`) și pe Linux (`xdg-open`). Exemplul: `/run @CORP_PAP_OFFICE(song: true)` în
`docs/examples` (scena Code Monkey, cântată de Cypher).

## Teste de consistență (cu modelul real)

`pnpm test` verifică codul, fără LLM. `pnpm eval` verifică **agenții**, cu modelul real
(`OPENROUTER_API_KEY` în `.env`): scenarii scurte pe exemplele din `docs/examples`, cu întrebări
care au un răspuns corect.

```sh
pnpm eval                       # toate scenariile, de 3 ori fiecare
pnpm eval --only fapte,capcane  # doar unele
pnpm eval --runs 5 --model openai/gpt-4o --judge-model openai/gpt-4o
```

| Scenariu     | Ce verifică                                                      |
| ------------ | ---------------------------------------------------------------- |
| `fapte`      | starea `📌` e adevărul: cine are evantaiele, câte grade          |
| `identitate` | alias-uri (Wade = Deadpool) și legături (Anran și Wuyang, frați) |
| `capitole`   | ce s-a întâmplat în alt capitol nu se scurge în cel curent       |
| `reluare`    | o sesiune salvată și reluată: rezumat, amintiri                  |
| `capcane`    | nu inventează ce nu s-a întâmplat                                |
| `cunoștințe` | Cypher răspunde din glosarul habitatului                         |

Fiecare întrebare are verificări pe text (`must`, `mustNot`, `mentionsState`) și, unde textul
nu ajunge, o afirmație verificată de un LLM-judecător. Modelul nu e determinist: contează cât
de des iese bine (3/3, 1/3), nu o singură rulare. Raportul complet (răspunsuri, motive) ajunge
în `eval-results/<data>.json`, ca să compari înainte și după o schimbare. Scenariile sunt în
[packages/core/eval/scenarios.ts](packages/core/eval/scenarios.ts); `pnpm test` verifică
doar că pregătirea lor merge.
