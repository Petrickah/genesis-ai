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

```kn
[➡️] EMOJI(cheie: valoare, ...) [ date, ... ] { comenzi copil }
```

Toate părțile în afară de emoji sunt opționale:

| Parte          | Rol                                    | Exemplu                                 |
| -------------- | -------------------------------------- | --------------------------------------- |
| `➡️`           | marchează un **pas** executabil        | `➡️ 💬(...)`                             |
| `EMOJI`        | tipul comenzii                         | `👤`, `🧠`, `⚓️`                          |
| `( ... )`      | **atribute** `cheie: valoare`          | `(agent: "Magneto", id: @KRK_AGT_MAGN)` |
| `[ ... ]`      | **date**: o listă de valori            | `[ "Elegant", "Ferm" ]`                 |
| `{ ... }`      | **corp**: alte comenzi                 | `{ 🧩(...) ➡️ 💬(...) }`                  |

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
șirul `"X"`. Așa `@ACTIVE == "ACTIVE"`. Unele simboluri sunt rezervate (secțiunea 7).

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
- **`➡️` în fața unui `👤` sau `🧠`** înseamnă că acel agent sau scenariu pornește când e încărcat.
  Un `👤` fără `➡️` e doar un șablon sau o descriere.

## 4. Vocabular

### Nucleul: comenzi pe care runtime-ul le înțelege

| Emoji | Nume        | Atribute principale                    | Ce face                                                                 |
| ----- | ----------- | -------------------------------------- | ----------------------------------------------------------------------- |
| 🧠    | concept     | `concept`, `id`                        | o unitate de cunoaștere; ca scenariu, grupează agenți și date           |
| 👤    | agent       | `agent` / `template`, `id`, `model`    | un agent: identitate + pași + reguli                                    |
| 📑    | fragment    | `fragment`, `id`, `source`             | un bloc cu nume: date (ex. dintr-o sursă) și/sau pași refolosibili      |
| 🔑    | chei        | (date: `[ @Termen, ... ]`)             | termenii de glosar ai comenzii-părinte                                  |
| 📝    | descriere   | `type` (opțional)                      | text despre părinte; într-un `💬`, instrucțiuni pentru LLM              |
| 📂    | conținut    | `content`                              | text exact; într-un `💬`, chiar cuvintele spuse                         |
| 📌    | stare       | `set`, `value`                         | o variabilă a părintelui (vezi §3)                                      |
| ⚓️    | ancoră      | `condition`, `event`, `anchor`, `id`   | o **regulă** care rulează corpul la condiție/eveniment, sau un principiu fix (§5) |
| 🔀    | selecție    | `on`                                   | dintre ancorele din corp rulează **doar prima** care se potrivește      |
| 🛰️    | canal       | `listener`, `id`, date: abonați        | un canal de evenimente și agenții abonați la el                         |
| 📡    | semnal      | `event`, `listener`, `target`          | emite un eveniment pe un canal                                          |
| 💬    | mesaj       | `type`, `to`                           | agentul vorbește; cu `📂` spune textul exact, fără `📂` generează cu LLM  |
| 🧬    | operație    | `op`, `target`, ...                    | rulează o operație cu nume (vezi §6)                                    |
| 🔗    | legătură    | `type`, date: referințe                | `type: "Inheritance"` moștenește un template; altfel, o relație         |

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

## 5. Execuție

1. **Încărcare.** Se citesc toate fișierele `.kn`. Toate `id`-urile, stările inițiale `📌`, canalele `🛰️`
   și regulile `⚓️` se înregistrează.
2. **Pornire.** Comenzile de top cu `➡️` rulează în ordine. Pentru un `🧠` cu `➡️`, rulează agenții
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
   `on: "INPUT"` leagă selecția de un eveniment.
6. **Moștenire `🔗`.** `🔗(type: "Inheritance") [ @TEMPLATE ]` copiază identitatea template-ului în
   agent. Ce declară agentul are prioritate.

`/trace` din consolă arată exact acest drum: ce pas a rulat, ce ancoră s-a declanșat și de ce.

## 6. Consola, LLM-ul și TypeScript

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

## 7. Simboluri rezervate

| Simbol     | Sens                                          |
| ---------- | --------------------------------------------- |
| `@SELF`    | agentul în care se află comanda               |
| `@USER`    | utilizatorul din consolă                      |
| `@INPUT`   | ultimul mesaj al utilizatorului               |
| `@GLOBAL`  | toți agenții (ca destinatar `to:`)            |

## 8. Diferențe față de fișierele vechi

| Vechi                                                  | v0.2                                          | De ce                                     |
| ------------------------------------------------------ | --------------------------------------------- | ----------------------------------------- |
| corp în `[ ... ];` (agent, overwatch, code_monkey)     | corp în `{ ... }`, fără `;`                   | `[ ]` rămâne doar pentru date             |
| tag-uri `#Fritos`                                      | `🔑[ @Fritos ]`                               | `#` e doar comentariu                     |
| `[ @A::@B::@C ]` ca listă                              | `[ @A, @B, @C ]`                              | `::` e doar „membru”                      |
| `🧬(TYPE: "Description")`, `🧬(POWER: ...)`              | `📝(type: "Description")`                     | `🧬` e doar operație                      |
| `📌` / `📡` fără `➡️` în reguli                           | `➡️ 📌`, `➡️ 📡`                                | un pas se vede din prima                  |
| `@TRUE`, `"true"`                                      | `true`                                        | un singur fel de boolean                  |
| `"95°C"` comparat cu `>`                               | `95`                                          | comparațiile numerice merg pe numere      |
| `condition: "@A::x == Y"` (șir)                        | `condition: @A::@x == "Y"`                    | expresia se verifică la parsare           |
| `⚓️(condition: @X::@NEGOTIATION_START == @TRUE)`        | `⚓️(event: "NEGOTIATION_START")`              | evenimentele au formă proprie             |
| `ID` / `id`, `TYPE` / `type` amestecate                | orice, se normalizează la litere mici         | nu mai contează cum scrii                 |

## 9. Întrebări deschise

1. **📝 pentru descrieri.** E emoji-ul potrivit, sau preferi altul?
2. **White papers.** În v0.2, un white paper e un `🧠` care conține alte `🧠`, sau un `📑` cu `source:`.
   Vrei un emoji separat (`📄`)?
3. **Ramura „altfel”.** `🔀` cu un `⚓️` fără condiție la final acoperă cazul. Ajunge, sau vrei un `else` explicit?
4. **Workspace.** Rămân `agents/` și `habitats/<temă>/`, sau un habitat devine pur și simplu un `🧠` de top?
