# Krakoa Nexus DSL (KN-DSL) — specificație v0.2 (propunere)

> **Stare:** propunere, încă neimplementată. Parserul actual (`packages/kn-dsl`) folosește
> sintaxa v0.1 (`🧬 agent X { ... }`) și va fi înlocuit după ce această specificație e acceptată.
> Exemple complete: [`docs/examples/`](examples/).

KN-DSL descrie **cine sunt** agenții și **ce fac**. Pornește de la modelul din
`exemplu_dialoguri.kn` și păstrează trei idei din proiectul vechi:

1. **O singură formă de comandă.** Emoji-ul spune ce este comanda; restul e mereu la fel.
2. **Identitate și comportament în același loc.** Fără `➡️`, o comandă *descrie*. Cu `➡️`, *face* ceva.
3. **Behavior tree, nu VM.** Pașii rulează în ordine, iar regulile `⚓️` decid ce ramuri se activează.

---

## 1. Forma unei comenzi

```text
[➡️] EMOJI(cheie: valoare, ...) [ date, ... ] { comenzi copil }
```

Toate părțile în afară de emoji sunt opționale:

| Parte          | Rol                                    | Exemplu                                 |
| -------------- | -------------------------------------- | --------------------------------------- |
| `➡️`           | marchează un **pas** executabil        | `➡️ 💬(...)`                            |
| `EMOJI`        | tipul comenzii                         | `👤`, `🧠`, `⚓️`                        |
| `( ... )`      | **atribute** `cheie: valoare`          | `(agent: "Magneto", id: @KRK_AGT_MAGN)` |
| `[ ... ]`      | **date**: o listă de valori            | `[ "Elegant", "Ferm" ]`                 |
| `{ ... }`      | **corp**: alte comenzi                 | `{ 🧩(...) ➡️ 💬(...) }`                |

Reguli:

- **Corpul e mereu `{ }`, datele mereu `[ ]`.** Nu există `;`.
- **Primul atribut numește comanda**, prin convenție: `👤(agent: "Magneto", ...)`, `🧠(concept: "The Cradle", ...)`.
- **`id: @NUME` declară un identificator** la care se pot referi alte comenzi.
- **Cheile nu țin cont de majuscule**: `ID`, `Id` și `id` sunt același lucru. În exemple folosim litere mici.
- **Comentariile încep cu `#`** și țin până la capătul rândului. `#` nu se folosește pentru altceva.
- **Liniile `%%` sunt ignorate**, ca fișierele să poată sta și în notițe Obsidian.

## 2. Valori

| Tip       | Formă                              | Note                                                    |
| --------- | ---------------------------------- | ------------------------------------------------------- |
| șir       | `"text"`                           | pe un singur rând; `\"` pentru ghilimele                |
| text      | `"""text pe mai multe rânduri"""`  | indentarea comună se elimină                            |
| număr     | `95`, `0.5`, `-3`                  | fără unități: `temperature: 95`, nu `"95°C"`            |
| boolean   | `true`, `false`                    | înlocuiește `@TRUE` / `@FALSE`                          |
| referință | `@KRK_AGT_MAGN`                    | spre un `id` declarat, sau un simbol (vezi mai jos)     |
| cale      | `@KRK_AGT_MAGN::@DIPLOMATIC_LEVERAGE` | `::` înseamnă **doar** „membru al lui”               |

Listele se scriu **doar cu virgulă**: `[ @A, @B, @C ]`. Forma veche `[ @A::@B::@C ]` ar însemna
„membrul C al membrului B al lui A”.

O referință `@X` care nu e un `id` declarat e un **simbol**, adică o valoare cu nume, egală cu
șirul `"X"`. Așa `@ACTIVE == "ACTIVE"`. Unele simboluri sunt rezervate (secțiunea 8).

### Expresii (în `condition:`)

```kn
⚓️(condition: @NEX_AGT_WADE::@GRILL_TEMPERATURE > 90 and not @SELF::@STATUS == "BUSY")
```

| Operator                         | Sens                                                  |
| -------------------------------- | ----------------------------------------------------- |
| `==` `!=` `>` `<` `>=` `<=`      | comparație                                            |
| `~`                              | potrivire cu o expresie regulată: `@INPUT ~ "^tradu"` |
| `has`                            | textul menționează un concept (prin glosar)           |
| `and` `or` `not`                 | combinații logice                                     |

## 3. Declarație sau pas: `➡️`

Aceeași comandă are două sensuri, după cum are sau nu `➡️`:

```kn
📌(set: "GRILL_TEMPERATURE", value: 60)      # declarație: valoarea inițială
➡️ 📌(set: "GRILL_TEMPERATURE", value: 95)   # pas: schimbă valoarea când ajunge aici
```

- **Fără `➡️`**: comanda face parte din **identitate**: ce știe, ce este și cum se poartă agentul.
  Nu rulează.
- **Cu `➡️`**: comanda e un **pas**. Pașii dintr-un corp rulează în ordine, ca un `sequence`.
- **`➡️ @ID`** rulează pașii unui fragment `📑` (ca un apel de funcție).
- **`➡️` în fața unui `👤` sau `📄`** înseamnă că acel agent sau scenariu pornește când e încărcat.
  Un `👤` fără `➡️` e doar un șablon sau o descriere.

## 4. Vocabular

### Nucleul: comenzi pe care runtime-ul le înțelege

| Emoji | Nume        | Atribute principale                    | Ce face                                                                           |
| ----- | ----------- | -------------------------------------- | --------------------------------------------------------------------------------- |
| 📄    | paper       | `paper`, `id`                          | o foaie albă: namespace pentru orice (concepte, fragmente, agenți); indexul unui habitat |
| 🧠    | concept     | `concept`, `id`                        | o unitate atomică de cunoaștere                                                   |
| 👤    | agent       | `agent` / `template`, `id`, `model`    | un agent: identitate + pași + reguli                                              |
| 📑    | fragment    | `fragment`, `id`, `source`             | un bloc cu nume: date (ex. dintr-o sursă) și/sau pași refolosibili                |
| 🔑    | chei        | (date: `[ @Termen, ... ]`)             | termenii de glosar ai comenzii-părinte                                            |
| 📝    | descriere   | `type` (opțional)                      | „hârtie și creion”: text despre părinte; într-un `💬`, instrucțiuni pentru LLM    |
| 📂    | conținut    | `content`                              | text exact; într-un `💬`, chiar cuvintele spuse                                   |
| 📌    | stare       | `set`, `value`                         | o variabilă a părintelui (vezi §3)                                                |
| ⚓️    | ancoră      | `condition`, `event`, `anchor`, `id`   | o **regulă** care rulează corpul la condiție/eveniment, sau un principiu fix (§5) |
| 🔀    | selecție    | `on`                                   | dintre ancorele din corp rulează **doar prima** care se potrivește                |
| 🛰️    | canal       | `listener`, `id`, date: abonați        | un canal de evenimente și agenții abonați la el                                   |
| 📡    | semnal      | `event`, `listener`, `target`          | emite un eveniment pe un canal                                                    |
| 💬    | mesaj       | `type`, `to`                           | agentul vorbește; cu `📂` spune textul exact, fără `📂` generează cu LLM          |
| 🧬    | operație    | `op`, `target`, ...                    | „ADN-ul”: rulează o operație cu nume (vezi §7)                                    |
| 🔗    | legătură    | `type`, date: referințe                | `type: "Inheritance"` moștenește un template; altfel, o relație                   |

### Fațetele: comenzi descriptive, deschise

Orice alt emoji e o **fațetă**: o informație despre părinte, transmisă LLM-ului ca parte din
identitate. Nu au nevoie de cod nou. Le folosești și apar automat în contextul agentului.
Cele din proiectul vechi:

| Emoji | Folosire tipică                                   |
| ----- | ------------------------------------------------- |
| 🧩    | `stance`: atitudine, trăsături                    |
| 🎭    | `intent`: tonul unui mesaj (în `💬`)              |
| ☢️    | `critical`: ce e critic pentru agent              |
| ⚖️    | `intent: "Policy"`: politică, principiu           |
| 📍    | `node`: un loc                                    |
| 🌍    | `coordinates`: poziție geografică                 |
| 🔓    | `asset`: o resursă                                |
| 🩺    | `type`, `status`: proprietăți, stare descriptivă  |
| 🛡️    | `security`                                        |

Regula de extindere: **o fațetă nouă nu cere cod. O comandă de nucleu nouă cere cod în runtime.**

### Atributul `file:`

Orice comandă poate primi `file: "cale/spre/fișier.md"`, relativ la fișierul `.kn`. Atunci
conținutul ei stă în fișierul markdown, iar comanda din `.kn` rămâne o intrare de index:
titlu, chei și un rezumat (§6).

## 5. Execuție

1. **Încărcare.** Se citesc toate fișierele `.kn`. Toate `id`-urile, stările inițiale `📌`, canalele `🛰️`
   și regulile `⚓️` se înregistrează.
2. **Pornire.** Comenzile de top cu `➡️` rulează în ordine. Pentru un `📄` cu `➡️`, rulează agenții
   cu `➡️` din corpul lui. Pentru fiecare agent, rulează pașii `➡️` din corp.
3. **Pași.** Un pas reușește sau eșuează. Într-un corp, pașii rulează până la primul eșec (`sequence`).
4. **Reguli `⚓️`.** Sunt mereu active, nu doar când execuția „trece pe lângă” ele:
   - cu `event:`: se verifică la fiecare `📡` cu acel eveniment, dacă agentul e abonat la canal;
   - doar cu `condition:`: se verifică după fiecare schimbare de stare și rulează **o dată**, când
     condiția devine adevărată;
   - cu ambele: evenimentul o trezește, condiția decide;
   - fără niciuna, într-un `🔀`: ramura implicită;
   - fără niciuna, în afara unui `🔀`: o **ancoră descriptivă**, adică un principiu fix al
     părintelui („legea imuabilă” din designul vechi). Face parte din identitate și nu rulează.
5. **Selecție `🔀`.** Verifică ancorele din corp în ordine și o rulează doar pe prima potrivită.
   `on: "INPUT"` leagă selecția de un eveniment. Așa se scrie și un „altfel” (mai jos).
6. **Moștenire `🔗`.** `🔗(type: "Inheritance") [ @TEMPLATE ]` copiază identitatea template-ului în
   agent. Ce declară agentul are prioritate.

`/trace` din consolă arată exact acest drum: ce pas a rulat, ce ancoră s-a declanșat și de ce.

### Cum arată un „altfel”

În programare, un `else` înseamnă „dacă nu s-a potrivit nimic de mai sus, fă asta”. În KN,
un `🔀` cu ancore pe rând ține loc de `if / else if / else`. Ultima ancoră, fără condiție, e
„altfel”:

```kn
🔀 {
    ⚓️(condition: @SELF::@HEALTH < 20) {     # dacă e grav rănit
        ➡️ 🧬(op: "RETREAT")
    }
    ⚓️(condition: @SELF::@HEALTH < 60) {     # altfel, dacă e rănit
        ➡️ 🧬(op: "HEAL")
    }
    ⚓️ {                                      # altfel
        ➡️ 🧬(op: "ATTACK")
    }
}
```

Fără `🔀`, ancorele sunt independente: dacă două se potrivesc, rulează amândouă.

## 6. Workspace, habitate și fișiere markdown

Un workspace e un dosar cu fișiere `.kn` și `.md`. Fișierele `.kn` sunt **harta**: cine există,
cum se leagă și unde e conținutul. Fișierele `.md` sunt **teritoriul**: textul propriu-zis.

```text
workspace/
├─ agents/cypher.kn            # agenți (pot sta în orice .kn)
└─ habitats/
   └─ mutants/
      ├─ index.kn              # 📄 indexul habitatului
      └─ notes/
         ├─ krakoa.md
         └─ hox-01.md
```

- **Un habitat** e un dosar cu un `index.kn`, al cărui `📄` de top e indexul temei.
- **Indexul** conține câte o intrare (`🧠`, `📑` …) pentru fiecare fișier `.md`, cu `file:`, chei `🔑`
  și un rezumat `📝`. Din cheile `🔑` se construiește glosarul habitatului.
- **Fișierele `.kn` pot sta oriunde** în workspace; GenesisAI le citește pe toate.

Exemplu complet: [`docs/examples/habitat-mutants/`](examples/habitat-mutants/).

### LLM-ul nu scrie și nu citește KN

LLM-ul nu trebuie să știe sintaxa KN, iar asta e regulă, nu doar preferință:

- **Spre LLM** pleacă JSON: identitatea agentului (Identity Matrix) și contextul (§7).
- **De la LLM** vine JSON validat după o schemă. Codul GenesisAI îl transformă în KN.

Exemplu: un agent creează o notiță nouă cu pasul `➡️ 🧬(op: "WRITE_NOTE", habitat: @HAB_MUTANTS)`.

1. LLM-ul primește cererea și răspunde **doar** cu:
   ```json
   {
     "title": "Porțile Krakoei",
     "kind": "concept",
     "keys": ["Portal", "Teleportare"],
     "summary": "Rețeaua de porți care leagă Krakoa de habitate.",
     "markdown": "# Porțile Krakoei\n\n..."
   }
   ```
2. Codul verifică JSON-ul după schemă. Dacă nu se potrivește, cere din nou sau renunță.
3. Codul scrie `notes/portile-krakoei.md` și construiește intrarea de index ca **obiect AST**.
   Printerul o transformă în text KN, deci sintaxa e corectă prin construcție.
4. Indexul nou e parsat din nou **înainte** de salvare. Dacă nu e valid, nu se salvează nimic.
5. Glosarul se actualizează pe loc.

La fel funcționează **reindexarea**: o comandă `/index` găsește fișierele `.md` din habitat care
nu apar în index și cere LLM-ului doar cheile și rezumatul lor, tot ca JSON.

## 7. Consola, LLM-ul și TypeScript

**Mesajele din consolă.** Fiecare mesaj al utilizatorului emite evenimentul `INPUT`, iar textul lui
e disponibil ca `@INPUT`. Agentul activ îl primește. Răspunsurile `💬(to: @USER)` apar în consolă.

**Când se cheamă LLM-ul.** Doar la `💬` fără `📂`. Atunci LLM-ul primește:
- **identitatea** agentului: toate declarațiile lui fără `➡️` (fațete, 🔑, 📝, stare), aplatizate
  într-un „buletin” JSON, adică Identity Matrix din designul vechi;
- **contextul** adus de `🧬(op: "RECALL", ...)`;
- **instrucțiunile** din `📝` și tonul din `🎭` ale mesajului;
- conversația de până atunci.

Un `💬` cu `📂` e determinist: nu cheamă LLM-ul. Așa poți scrie scene fixe, ca în benzile
desenate, și răspunsuri generate în același limbaj.

**Operații `🧬` și TypeScript.** O operație caută un handler după `op`:
- cele de bază vin cu GenesisAI: `RECALL`, iar altele se adaugă pe parcurs;
- cele proprii stau în workspace, în `ops/<nume>.ts`, de exemplu `ops/sign_treaty.ts`:

```ts
// workspace/ops/sign_treaty.ts
export default async function (ctx, args) {
  ctx.set("TREATY", args.data);
  ctx.log(`Tratat semnat cu ${args.target}`);
  return "success";
}
```

Node rulează TypeScript direct, deci fișierul se încarcă la execuție, fără build. Asta acoperă
ideea de „cod TypeScript interpretabil la execuție” **fără** ca KN să devină un superset de
TypeScript. Un superset ar însemna să parsăm tot TypeScript-ul, ceea ce e enorm, iar fișierele
`.kn` ar deveni greu de citit. Așa, KN descrie structura și deciziile, iar TypeScript face calculul.

## 8. Simboluri rezervate

| Simbol     | Sens                                          |
| ---------- | --------------------------------------------- |
| `@SELF`    | agentul în care se află comanda               |
| `@USER`    | utilizatorul din consolă                      |
| `@INPUT`   | ultimul mesaj al utilizatorului               |
| `@GLOBAL`  | toți agenții (ca destinatar `to:`)            |

## 9. Diferențe față de fișierele vechi

| Vechi                                                  | v0.2                                          | De ce                                     |
| ------------------------------------------------------ | --------------------------------------------- | ----------------------------------------- |
| corp în `[ ... ];` (agent, overwatch, code_monkey)     | corp în `{ ... }`, fără `;`                   | `[ ]` rămâne doar pentru date             |
| tag-uri `#Fritos`                                      | `🔑[ @Fritos ]`                               | `#` e doar comentariu                     |
| `[ @A::@B::@C ]` ca listă                              | `[ @A, @B, @C ]`                              | `::` e doar „membru”                      |
| `🧬(TYPE: "Description")`, `🧬(POWER: ...)`            | `📝(type: "Description")`                     | `🧬` e doar operație                      |
| `📌` / `📡` fără `➡️` în reguli                        | `➡️ 📌`, `➡️ 📡`                             | un pas se vede din prima                  |
| `@TRUE`, `"true"`                                      | `true`                                        | un singur fel de boolean                  |
| `"95°C"` comparat cu `>`                               | `95`                                          | comparațiile numerice merg pe numere      |
| `condition: "@A::x == Y"` (șir)                        | `condition: @A::@x == "Y"`                    | expresia se verifică la parsare           |
| `⚓️(condition: @X::@NEGOTIATION_START == @TRUE)`       | `⚓️(event: "NEGOTIATION_START")`              | evenimentele au formă proprie             |
| `🧠` ca scenariu care conține agenți și alte concepte   | `📄(paper: ...)`                              | `🧠` rămâne atomic; `📄` e namespace-ul    |
| `ID` / `id`, `TYPE` / `type` amestecate                | orice, se normalizează la litere mici         | nu mai contează cum scrii                 |

## 10. Decizii și întrebări deschise

Decise:

- `📝` = descriere („hârtie și creion”), `🧬` = doar operație („ADN-ul”).
- `📄` = foaie albă, un namespace pentru orice; la rădăcina unui habitat, e indexul lui.
- „Altfel” se scrie cu `🔀` și o ancoră fără condiție la final, fără sintaxă nouă.
- Workspace = fișiere `.kn` care indexează fișiere `.md`. LLM-ul lucrează doar cu JSON.

Deschise:

1. **Frontmatter în `.md`.** Propunere: fișierul markdown are doar `id: KRK_CON_KRAKOA` în
   frontmatter, ca să știe ce intrare îl indexează. Cheile și rezumatul stau numai în `.kn`.
2. **Agenții.** Rămân în `agents/`, comuni pentru tot workspace-ul, sau pot sta și într-un habitat
   (agenți specializați pe o temă)?
