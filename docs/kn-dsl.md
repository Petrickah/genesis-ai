# Krakoa Nexus DSL (KN-DSL) — specificație v0.4

> **Stare:** implementat. Limbajul (gramatică, AST, printer) e în `packages/kn-dsl`, iar
> runtime-ul (workspace prin `file:`, behavior tree, constructorul de prompt, hook-ul de
> frontmatter) e în `packages/core`. Operația `WRITE` scrie notițe în memorie (§7).
> Exemple complete: [`docs/examples/`](examples/); un joc de rol: [`docs/ttrpg/`](ttrpg/) (§12).
>
> **Nou în v0.4:**
> - **Limbajul se extinde din workspace** (§5, „Extinde limbajul din workspace”): scheme `🧱`
>   pentru fațete, operații, funcții și zaruri; cod `.ts` legat cu `file:`. Fațetele cu schemă
>   se pot chema (`➡️ @FAȚETĂ(reply: …)`), cu parametri de apel și pași proprii.
> - **Expresii și timp:** aritmetică, funcții (`roll`, `min`, `max`, …), zaruri cu seed, `@TURN`,
>   stare pe fațete, `each:` peste o listă din execuție.
> - **Behavior tree complet** (§5): `🔀` cu `best:`, `random:` și `fallthrough:`; decoratorii
>   `⚓️(once:, cooldown:, chance:)`; repetiția `🔁(until:|while:, max:)`.
> - **Programe:** programul principal `➡️ 📄(main: true)`, care rulează la pornire; protocoale
>   `🧠` cu parametri `📥`; moștenire `🔗` pentru orice entitate, cu modele `template: true`.
> - **Ce intră în prompt:** `prompt: false` pe orice structură, `🗂️(hide:)` pentru coloane,
>   `RECALL` în fișă (mereu în context, cu `label:`), secțiunile `.md` ale unei fațete cu `file:`
>   ca cunoștințe, regula „fiecare vorbește doar în numele lui”.
> - **Consola:** jucători umani (`👤(player:)`, `@PLAYER`), adresare cu salut sau la vocativ.
> - **Convenția Krakoan** (§4): numele primul, apoi `id`; felurile unei comenzi se exclud;
>   moștenirea după nume. Sugestii cu reparație în editor și `genesis check --fix`.
>
> Programele v0.3 rulează neschimbate, cu o excepție: la moștenire, o declarație cu alt nume
> decât cea din model (`🧩(stance: "Regală")` peste `🧩(stance: "Calm")`) se adaugă acum, nu o
> mai înlocuiește. `genesis check` poate da avertismente sau sugestii noi.
>
> **Prima dată aici?** Începe cu [§11, ghidul](#11-ghid-un-program-de-la-zero): un program
> scris pas cu pas, apoi cum ții lucrurile în cât mai puține fișiere. Pentru un joc de rol,
> continuă cu [§12](#12-ghid-un-joc-de-la-zero).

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
  Cheile pe care le folosește interpretorul au nume în engleză și un alias în română: `condition:` = `condiție:` (§4).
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
| `has`                            | textul menționează o intrare, prin glosar; pentru un habitat sau un `📄`, oricare dintre intrările lui: `@INPUT has @HABITAT`. Un termen de cel puțin 5 litere acceptă o terminație scurtă: „evantai” găsește „evantaiele” |
| `≈`                              | potrivire după sens, judecată de un LLM: `@INPUT ≈ "oboseală, nevoia de pauză"` sau `@INPUT ≈ @ID` (titlul, cheile și textul intrării). Pe Mac: Option+X |
| `and` `or` `not`                 | combinații logice                                     |
| `+` `-` `*` `/`                  | aritmetică: `@TURN + 3`, `@HP - roll("1d6")`; `+` cu un text lipește textele. Minusul cere spații: `@A-1` e un id |
| `nume(...)`                      | o funcție: `roll("1d20+4")`, `max(@A, 3)`, `min`, `floor`, `count(listă)`, `random(listă)`, plus zarurile și funcțiile declarate în workspace |

#### `~`, `has` și `≈`

- `~` și `has` sunt exacte și gratuite: aceeași intrare dă mereu aceeași ramură. Pune-le primele.
- `≈` prinde nuanța: „sunt praf, nu mai pot” se potrivește cu `"oboseală, epuizare"` fără
  niciun cuvânt comun. Costă un apel LLM, dar unul singur: când arborele ajunge la primul `≈`,
  toate condițiile `≈` din ramurile rămase se judecă împreună. La un eveniment (`📡`), la fel:
  `≈` ale tuturor celor care ascultă, într-un apel. Același mesaj nu se judecă de două ori.
- Clasificatorul doar spune ce se potrivește (un scor 0–1; de la 0.5 e adevărat). Ramura o
  alege tot arborele, în ordinea din fișier: dacă un mesaj se potrivește cu două ramuri, câștigă
  prima. Dacă clasificatorul nu răspunde, `≈` e fals și se merge mai departe.
- `/dry` și `/trace` arată scorul și motivul: `ramura 2/5 (@INPUT ≈ "…") [≈ 0.85 — oboseală
  spusă indirect]`. La `/dry` trierea e reală (replicile nu).
- Modelul: `GENESIS_TRIAGE_MODEL` (implicit modelul agenților). Cu `GENESIS_TRIAGE_URL` trierea
  merge la alt server, de exemplu un model mic în Ollama. Cu `GENESIS_TRIAGE_DECISIONS` (un
  model de decizie OpenRouter, de exemplu `upstage/solar-decide`), fiecare descriere e o
  întrebare da/nu, scorul e probabilitatea lui „da”, iar plata e doar pe intrare (fără „de ce”
  în trace). `pnpm eval:triere` măsoară cât de bine nimerește. Fără LLM (mock, teste), `≈` se
  potrivește pe cuvinte cu aceleași prime 5 litere.

## 3. Declarație sau pas: `➡️`

Aceeași comandă are două sensuri, după cum are sau nu `➡️`:

```kn
📌(set: "GRILL_TEMPERATURE", value: 60)      # declarație: valoarea inițială
➡️ 📌(set: "GRILL_TEMPERATURE", value: 95)   # pas: schimbă valoarea când ajunge aici
```

- **Fără `➡️`**: comanda face parte din **identitate**: ce știe, ce este și cum se poartă agentul.
  Nu rulează.
- **Cu `➡️`**: comanda e un **pas**. Pașii dintr-un corp rulează în ordine, ca un `sequence`.
- **`➡️ @ID`** face ce e `@ID`: rulează pașii unui fragment `📑` (ca un apel de funcție), ai
  unui program `📄` sau ai unui protocol `🧠` cu pași; un agent `👤(agent:)` vorbește; un rol
  cu id (`👤(actor: @AGENT, id: @ROL)`) rulează pașii lui cu vocea agentului; o fațetă cu
  schemă rulează pașii schemei ei (vezi „Fațete chemabile”); o **cunoaștere**
  (un `🧠` fără pași, o fișă, un rol fără pași) intră în context, ca
  `🧬(op: "RECALL", target: @ID)`. Cu argumente, `➡️ @ID(unghi: "rece")`. Așa un fragment poate
  chema cheia unui rând, `➡️ @ARGS::@KEY`, fără să știe ce e.
- **`@ID(...)` fără `➡️`** pune conținutul fragmentului chiar acolo, la încărcare: un șablon
  (vezi „Funcții” în §5).
- **`➡️` în fața unui `👤` sau `📄`** înseamnă că acel agent sau scenariu pornește când e încărcat.
  Un `👤` fără `➡️` e doar un șablon sau o descriere.
- **În corpul unei ancore `⚓️`** (o regulă sau o ramură) și al unui `🔁`, `💬 🧬 📌 📡 🔀 🔁` sunt pași și fără
  `➡️`: acolo nu au alt sens. Forma scurtă e cea canonică (așa scrie printer-ul). Rămân cu `➡️`
  apelurile `➡️ @F` (fără el, `@F` se desface pe loc) și `🔀(on: ...)` rămâne regulă.
  Un `💬` fără `to:` răspunde utilizatorului. Cea mai scurtă ramură:

```kn
⚓️(condition: @INPUT ~ "haos") {
    💬 { 📝[ "Impune liniștea." ] }
}
```

**Pe scurt: unde pui `➡️`.** Contează unde stă comanda, nu ce comandă e:

| Unde stă comanda | Fără `➡️` | Cu `➡️` |
| --- | --- | --- |
| direct în corpul unei entități (`👤 📄 🧠 📑 🔓`) | declarație: `📌` = valoarea inițială, `🧬 RECALL` = mereu în context, `💬 📂` = exemple de replici, `🔀(on:)` / `⚓️(condition:)` = regulă | pas: rulează când entitatea e pornită sau chemată |
| în corpul unei `⚓️` sau al unui `🔁` | pas (`💬 🧬 📌 📡 🔀 🔁`) | tot pas (forma lungă) |
| un fragment `@F(...)`, oriunde | șablon: se desface pe loc, la încărcare | apel: rulează la execuție, ca o funcție |
| în capul unui fișier (`👤`, `📄`) | descriere, șablon | pornește la încărcare |

De aceea un fragment chemat (`📑 Wounded Pride`) își scrie pașii cu `➡️`: corpul lui e corpul
unei entități, unde stau și parametrii `📥`. Iar în ramurile unui `🔀`, un `🧬 RECALL` nu cere
`➡️`, dar un apel `➡️ @F` da: fără el, `@F` s-ar desface acolo ca șablon.

## 4. Vocabular

### Rolurile blocurilor: ce e fiecare

Fiecare bloc are un singur rol. Când nu știi ce să folosești, întreabă-te ce vrei să fie lucrul
respectiv: ceva ce rulează, ceva ce se cheamă, ceva ce se știe sau un model.

| Bloc                                                  | Rolul                           | Cum îl folosești                                                                                                                        | Seamănă cu                                       |
| ----------------------------------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `➡️ 📄` la începutul fișierului său                     | **program** (scenă, masă)       | `/run @ID`, `➡️ @ID` dintr-un agent; cu parametri `📥`: `➡️ @ID(song: true)`. Pașii `➡️` din el rulează în ordine                         | un program cu `main(args)`                        |
| `📄` fără `➡️` la începutul unui fișier importat       | **habitat** (namespace)         | glosarul temei, `@INPUT has @HAB`, `RECALL … from: @HAB`. Pașii `➡️` scriși direct în el nu pornesc (încărcarea avertizează)             | un namespace, un pachet                          |
| `📄` în alt `📄`                                        | o secțiune                      | grupează intrări în interiorul unui habitat sau al unui program                                                                         | un namespace imbricat                            |
| `📑`                                                  | **funcție**                     | `➡️ @F(arg: …)` rulează acum; `@F(arg: …)` fără `➡️` se desface la încărcare; `each:` pe un tabel, `for:` pentru un agent                 | o funcție; fără `➡️`, un macro                    |
| `🧠`                                                  | **cunoaștere** atomică          | `➡️ @C` sau `RECALL @C` (intră în context), glosarul, `≈`. Cu pași `➡️`, `➡️ @C` e un protocol, cu vocea celui care cheamă; cu `📥`, primește argumente ca un program: `➡️ @C(reply: "…")` | un document; cu pași, o procedură                |
| `👤(agent:)`                                          | **actor** cu LLM                | identitate (fațete), reguli `🔀`/`⚓️`, vocea lui în `💬`                                                                                 | un obiect cu comportament                        |
| `👤(player:)`                                         | personaj jucat de un om         | `@PLAYER`, `/joc`                                                                                                                       | utilizatorul, ca personaj                        |
| `template: true` + `🔗(type: "Inheritance") [ @T ]`   | **model**                       | declarațiile proprii le înlocuiesc pe cele moștenite cu același **nume**, celelalte se **adună**, la fel regulile; pașii `➡️` nu se moștenesc | o clasă de bază, dar cu regulile aditive (mixin) |
| `🧱`                                                  | **tip** sau schemă              | `struct:` (câmpuri), `facet:` (o fațetă nouă), `function:`, `dice:`, `op:`                                                              | un tip, o interfață                              |
| `🗂️` cu `🔹`                                           | **tabel** de date               | `@T::@CHEIE::@COLOANĂ`, `@F(each: @T)`                                                                                                  | un dicționar                                     |
| fațetele (`🧩 ⚖️ 🩺 🎵 …`)                             | **descriere**                   | intră în prompt; se citesc ca membri (`@X::@FAȚETA`)                                                                                    | câmpurile unui obiect                            |

Trei lucruri care nu se văd din tabel:

- **Regulile ascultă oriunde ar fi.** O regulă `⚓️`/`🔀` cu eveniment sau condiție, scrisă direct
  într-un `📄` (habitat sau program), e activă de la încărcare, chiar dacă nimeni nu rulează
  `📄`-ul (§5, „Reguli”). Ce nu pornește singur într-un habitat sunt doar pașii `➡️`.
- **Un program chemat rulează în contextul celui care îl cheamă.** `@INPUT` e mesajul care a
  pornit regula agentului, iar momentele scenei intră în jurnal sub numele ei. Argumentele lui
  se citesc cu `@ARGS::@NUME`, ca la un fragment.
- **Funcție sau protocol?** Un `📑` primește parametri și poate fi desfăcut ca șablon. Un `🧠` cu
  pași rămâne în primul rând cunoaștere (glosar, `RECALL`) și se cheamă fără argumente. Pentru
  „același lucru, cu altă valoare”, scrie un `📑`.

### Nucleul: comenzi pe care runtime-ul le înțelege

| Emoji | Nume        | Atribute principale                    | Ce face                                                                           |
| ----- | ----------- | -------------------------------------- | --------------------------------------------------------------------------------- |
| 📄    | paper       | `paper`, `id`                          | o foaie albă: namespace pentru orice (concepte, fragmente, agenți); indexul unui habitat |
| 🧠    | concept     | `concept`, `id`                        | o unitate atomică de cunoaștere                                                   |
| 👤    | agent       | `agent` / `template` / `actor`, `id`, `model`, `temperature`, date: alias-uri | un agent: identitate + pași + reguli; cu `actor: @ID`, rolul lui într-o scenă |
| 📑    | fragment    | `fragment`, `id`, `source`             | un bloc cu nume: date (ex. dintr-o sursă) și/sau pași refolosibili; cu parametri, o funcție |
| 📥    | parametru   | `param`, `value`, date: alte nume      | un parametru al fragmentului sau al programului `📄` părinte (`value:` = valoarea implicită) |
| 🗂️    | tabel       | `table`, `id`                          | rânduri `🔹`, căutate după cheie (§5)                                              |
| 🔹    | rând        | `key`, coloanele ca atribute, date     | un rând al tabelului-părinte                                                      |
| 🔑    | chei        | (date: `[ @Termen, ... ]`)             | termenii de glosar ai comenzii-părinte                                            |
| 📝    | descriere   | `type` (opțional)                      | „hârtie și creion”: text despre părinte; într-un `💬`, instrucțiuni pentru LLM    |
| 📂    | conținut    | `content`                              | text exact; într-un `💬`, chiar cuvintele spuse                                   |
| 📌    | stare       | `set`, `value`, `type`, `add`, `remove`, `clear` | o variabilă a părintelui (vezi §3); cu `type: "list"`, o listă; într-un `🧱`, un câmp |
| 🧱    | tip de date | `struct`, `id`, câmpuri `📌`           | un tip: o intrare cu `type: @TIP` primește câmpurile lui (§5, „Date”)              |
| ⚓️    | ancoră      | `condition`, `event`, `anchor`, `id`   | o **regulă** care rulează corpul la condiție/eveniment, sau un principiu fix (§5) |
| 🔀    | selecție    | `on`                                   | dintre ancorele din corp rulează **doar prima** care se potrivește                |
| 🛰️    | canal       | `listener`, `id`, date: abonați        | un canal de evenimente și agenții abonați la el                                   |
| 📡    | semnal      | `event`, `listener`, alte atribute     | emite un eveniment pe un canal; celelalte atribute se citesc cu `@EVENT::@CHEIE`  |
| 💬    | mesaj       | `type`, `to`                           | agentul vorbește; cu `📂` spune textul exact, fără `📂` generează cu LLM          |
| 🧬    | operație    | `op`, `target`, ...                    | „ADN-ul”: rulează o operație cu nume (vezi §7)                                    |
| 🔗    | legătură    | `type`, date: referințe                | `type: "Inheritance"` moștenește un model (orice entitate); altfel, o relație    |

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

### Cheile, în oricare limbă

Limbajul vorbește engleză: cheile pe care le citește interpretorul au un nume canonic în
engleză, pe care îl propune și editorul. Au și un alias în română, care rămâne valid: se scrie cu
sau fără diacritice și înseamnă exact același lucru (`genesis check` sugerează numele englez):

<!-- alias -->
```kn
⚓️(eveniment: "COUNCIL", condiție: @INPUT ≈ "o decizie grea") {
    💬(tip: "Note", către: @GEN_AGT_CYPHER) { 📝[ "Biletul tău." ] }
}
```

<!-- keys:start (generat din packages/kn-dsl/src/schema.ts: node scripts/keys-table.ts) -->
| Cheie | Alias în română | Ce înseamnă |
| ----- | --------------- | ----------- |
| `file` | `fisier` | conținutul vine dintr-un fișier .md, .kn sau un dosar |
| `paper` | `foaie` | titlul unei foi 📄 |
| `template` | `sablon` | un model: se moștenește (🔗 Inheritance), nu rulează și nu apare în căutări |
| `call` | `apel` | 📥 dintr-o schemă de fațetă: parametrul vine la apel, nu la declarare |
| `hide` | `ascunde` | coloanele unui tabel 🗂️ care nu intră în prompt, despărțite prin virgulă |
| `player` | `jucator` | un jucător: personajul unui om (fără LLM); @PLAYER e cel care scrie acum |
| `actor` | `rol` | rolul unui agent într-o scenă (@ID-ul agentului) |
| `struct` | `structura` | numele unui tip de date 🧱 |
| `facet` | `fateta` | o schemă 🧱 pentru o fațetă: numele ei (emoji: spune care) |
| `name` | `nume` | ce atribut dă numele fațetei, pentru @X::@NUME |
| `symbol` | `simbol` | cuvântul pentru \cuvânt în editor și în consolă |
| `function` | `functie` | o schemă 🧱 pentru o funcție din expresii |
| `dice` | `zar`, `zaruri` | o schemă 🧱 pentru zarurile jocului |
| `data` | `date` | 📥 într-o schemă: ce fel de valori are lista `[ ]` |
| `doc` | `descriere` | ce înseamnă, într-un rând |
| `required` | `obligatoriu` | 📥 într-o schemă: lipsa atributului e eroare |
| `label` | `eticheta` | numele afișat |
| `roll` | `arunca` | 🧱(dice:): notația zarurilor (1d20, 1d10, Nd6>=5) |
| `then` | `atunci` | 🎯: ce se întâmplă (+1d10, -1d10, reroll, keep) |
| `table` | `tabel` | titlul unui tabel 🗂️ |
| `key` | `cheie` | cheia unui rând 🔹 |
| `each` | `fiecare`, `foreach`, `for_each`, `pentru_fiecare` | cheamă fragmentul o dată pentru fiecare rând al tabelului |
| `for` | `pentru` | agentul pentru care se cheamă fragmentul |
| `param` | `parametru`, `parameter` | numele unui parametru 📥 |
| `source` | `sursa` | de unde vine conținutul |
| `temperature` | `temperatura` | temperatura LLM-ului (0 = consecvent) |
| `type` | `tip` | felul comenzii (Note, Inheritance, ...) sau tipul ei 🧱 (@TIP) |
| `to` | `catre` | cui îi vorbește 💬 (implicit utilizatorului) |
| `from` | `de_la`, `din` | de unde citește operația |
| `content` | `continut` | textul exact |
| `set` | `variabila` | numele variabilei 📌 |
| `value` | `valoare` | valoarea variabilei sau a parametrului |
| `add` | `adauga` | adaugă o valoare în lista variabilei |
| `remove` | `scoate`, `sterge` | scoate o valoare din lista variabilei |
| `clear` | `goleste` | golește lista variabilei |
| `target` | `tinta` | asupra cui lucrează (@ID) |
| `query` | `cautare` | textul după care caută |
| `limit` | `limita` | câte rezultate, cel mult |
| `event` | `eveniment` | numele evenimentului |
| `condition` | `conditie` | expresia care trebuie să fie adevărată |
| `anchor` | `ancora` | un principiu fix (ancoră fără condiție) |
| `on` | `la` | pe ce rulează selecția (INPUT, un eveniment) |
| `best` | `cel_mai_potrivit`, `cea_mai_potrivita` | dintre ramurile adevărate o alege pe cea cu scorul ≈ cel mai bun (o potrivire exactă bate orice ≈) |
| `random` | `aleator`, `la_intamplare` | dintre ramurile adevărate alege una la întâmplare (zarul sesiunii, cu seed) |
| `once` | `o_data`, `o_singura_data` | ancora rulează o singură dată pe sesiune (decoratorul Once) |
| `cooldown` | `pauza` | după ce a rulat, ancora așteaptă atâtea ture (@TURN) până poate rula din nou |
| `chance` | `sansa` | probabilitatea (0–1) ca ancora să ruleze când condiția e adevărată (zarul sesiunii) |
| `keys` | `chei` | numele unei liste 🔑: alt nume decât cea moștenită o adaugă, nu o înlocuiește |
| `until` | `pana_cand` | 🔁 se oprește cu succes când condiția devine adevărată (verificată după fiecare tură) |
| `while` | `cat_timp` | 🔁 repetă cât timp condiția e adevărată (verificată înaintea fiecărei ture) |
| `fallthrough` | `mai_departe`, `cascada` | o ramură care eșuează lasă loc următoarei (Selector clasic) |
| `listener` | `canal` | canalul de evenimente 🛰️ |
| `intent` | `intentie` | intenția / tonul |
| `stance` | `atitudine` | atitudinea |
| `critical` | `critic` | ce e critic |
| `op` | `operatie` | numele operației 🧬 |
| `part` | `parte` | partea unui cântec 🎵 |
| `status` | `stare` | starea descrisă |
| `semantic` | `sens`, `dupa_sens` | caută după sens, nu după cuvinte |
| `memory` | `memorie` | foaia e rădăcina memoriei pe termen lung |
| `main` | `principal` | habitatul sau agentul cu care pornește consola (altfel, primul găsit) |
| `digests` | `rezumate` | grupul ține rezumatele conversațiilor |
| `group` | `grup` | grupul de memorie al amintirii |
| `tags` | `etichete` | etichetele unei amintiri |
| `updated` | `actualizat` | ziua ultimei schimbări |
| `journal` | `jurnal` | aduce jurnalul sesiunii în context (false = nu) |
| `chapter` | `capitol` | capitolul unei sesiuni |

Fără alias: `id`, `concept`, `agent`, `prompt`, `fragment`, `emoji`, `strict`, `model`, `max`, `optional`, `prefix`, `format`, `in`, `direct`, `text`, `habitat`.
<!-- keys:end -->

Două chei care spun același lucru în aceeași comandă (`event:` și `eveniment:`) apar ca problemă
la încărcare.

Cheile pe care le inventezi tu (coloanele unui tabel, parametrii unei funcții) nu au un sens
cunoscut de interpretor. Celelalte nume ale lor le declari tu, în fragment:
`📥(param: "prag") [ "threshold", "stage" ]`.

### Convenția Krakoan

Limbajul primește multe forme corecte; una singură e **Krakoan**, ca „Pythonic” la Python.
`genesis check --hints` și editorul semnalează abaterile ca sugestii, cu reparație (quick fix în
editor, `genesis check --fix` pe tot workspace-ul).

- **Numele stă primul, apoi `id`, apoi restul.** Numele unei comenzi e atributul care spune ce
  e: `paper:`, `concept:`, `agent:`, `set:`, `stance:`, `op:`, `event:`. Deci
  `📌(set: "HP", target: @X, value: 3)`, nu `📌(target: @X, set: "HP", value: 3)`, și
  `📄(paper: "Legi", id: @LEGI)`, nu `📄(id: @LEGI, paper: "Legi")`. `id:` e opțional; când
  există, stă imediat după nume. Comenzile fără nume (`💬`, `🔀`, `🔁`, `🔗`, `📝`) n-au regulă.
- **Felurile unei comenzi se exclud.** Un `👤` e agent (`agent:`), model (`template:`), jucător
  (`player:`) sau actor (`actor:`), nu două deodată: `👤(agent: "Kurt", actor: @KRK_AGT_KURT)` e
  eroare. La fel `🧱` (`struct:`, `facet:`, `op:`, `function:`, `dice:`) și `📥` (`param:`,
  `data:`). Felul ales e numele, iar atributele care n-au sens pentru el sunt avertisment:

  | Fel        | Atributele lui (pe lângă `id`, `file`, `prompt`) |
  | ---------- | ------------------------------------------------ |
  | `👤(agent:)`    | `model`, `temperature`, `journal`, `main`, `type` |
  | `👤(template:)` | `model`, `temperature`, `journal`, `type`         |
  | `👤(player:)`   | `type`                                            |
  | `👤(actor:)`    | —                                                 |
  | `🧱(struct:)`   | —                                                 |
  | `🧱(facet:)`    | `emoji`, `name`, `symbol`, `strict`, `text`       |
  | `🧱(op:)`       | `strict`                                          |
  | `🧱(function:)` | —                                                 |
  | `🧱(dice:)`     | `roll`, `param`                                   |
  | `📥(param:)`    | `value`, `type`, `required`, `doc`, `label`, `call` |
  | `📥(data:)`     | `doc`, `label`                                    |

  La `👤`, `template:` e un fel, cu nume: `👤(template: "Krakoan")`, nu
  `👤(agent: "Krakoan", template: true)` (eroare, cu reparație). Pe celelalte entități,
  `template: true` rămâne marcajul de model.
- **Cheile canonice, în engleză.** Aliasurile românești rămân valide, dar primesc sugestie.
- **Forma scurtă a pașilor.** În corpul unei `⚓️` sau al unui `🔁`, `💬 🧬 📌 📡 🔀 🔁` sunt pași
  și fără `➡️` (§3); săgeata în plus e sugestie. Apelurile `➡️ @F` își păstrează săgeata.
- **Moștenirea după nume.** O declarație proprie o înlocuiește pe cea moștenită cu același emoji
  și același nume; cu alt nume, se adaugă. Fără nume scris, comanda poartă numele implicit
  (`🔑` se numește „Keys”), deci `🔑[ @Vreme ]` înlocuiește cheile modelului, iar
  `🔑(keys: "Storm") [ @Vreme ]` le adaugă. Înlocuirea printr-un nume implicit e sugestie (de
  obicei voiai să aduni); cu același nume scris, e voită și nu se semnalează.

Editorul propune atributele în aceeași ordine: într-o paranteză goală întâi felurile (numele),
apoi `id`, apoi restul; după ce ai ales felul, întâi `id`, apoi doar atributele care au sens
pentru el.

### Atributul `file:`

Orice comandă poate primi `file: "cale"`, relativ la fișierul `.kn`. Cu un `.md`, conținutul
comenzii stă în fișierul markdown, iar comanda rămâne intrarea lui de index. Cu un `.kn` sau un
dosar, comenzile de acolo sunt importate în corpul ei (§6). Cu un `.ts`, doar pe un `🧱`, schema
își ia codul din fișier (§5, „Cod din workspace”).

**O secțiune dintr-un `.md`.** `file: "x.md#Titlu"` leagă comanda doar de bucata de sub
heading-ul „Titlu” (orice nivel, `#` … `######`; majusculele și spațiile nu contează), până la
următorul heading de același nivel sau mai sus. Fără cale, `file: "#Titlu"` caută în fișierul
celui mai apropiat bloc-părinte legat de un `.md` (și peste importuri: un `📄(file: "x.kn")`
dintr-un bloc legat de `USER.md` caută tot în `USER.md`), iar `file: "#"` caută heading-ul cu
titlul comenzii. Un heading cu subtitlu se potrivește după partea dinainte de „ — ”, „ - ”, „: ”
sau „ (”: `#Cognitive Model` găsește `## Cognitive Model — how it works`. Numerotarea („1.”,
„IV.”) și markdown-ul (`**`, `` ` ``) nu contează: `intent: "Protecția Informației"` găsește
`## 1. **PROTECȚIA INFORMAȚIEI (RESPECT THE SACRED LAND)**`. Așa un fișier mare devine o
colecție: fiecare concept cu secțiunea lui.

```kn
📄(paper: "About Me", id: @ME_PAP_ABOUT, file: "USER.md") {
    📝[ "Cine sunt, pe scurt." ]
    🧠(concept: "Cognitive Model", id: @ME_CON_COGNITIVE, file: "#") {
        📝[ "Cum procesez informația." ]
    }
    🧠(concept: "Work Style", id: @ME_CON_WORK, file: "#Cum lucrez")
}
```

- Blocul KN rămâne: descrierea `📝`, câmpurile, fațetele și legăturile intră în prompt ca
  rezumat, iar textul din fișier vine după el.
- O secțiune luată de o intrare nu se repetă: părintele legat de tot fișierul (`USER.md`)
  primește doar ce rămâne (introducerea și secțiunile nelegate), iar o secțiune `##` nu mai
  conține subsecțiunea `###` luată de alt concept.
- `RECALL target: @ME_CON_COGNITIVE` și `RECALL query: @INPUT, from: @ME_PAP_ABOUT` aduc doar
  secțiunea. Un heading care nu există e o eroare la încărcare.
- **În fișa unui agent** (proprie sau moștenită), o declarație cu id și `file:` își păstrează
  rândul în identitate, iar textul din fișier intră în cunoștințe, ca detaliu: un
  `⚖️(id: @X, intent: "Protecția Informației", file: "#") [ "regula scurtă" ]` dă
  „Principiu „Protecția Informației”: regula scurtă.” și, la cunoștințe, „## Principiu:
  Protecția Informației” cu secțiunea din `.md`. Esențialul stă în `.kn` (instrucțiunea),
  explicația în fișier (cunoștința).
- În editor, hover pe `@ID` sau pe `file:` arată primele rânduri ale secțiunii și de unde vine
  (`USER.md#Cognitive Model · rândul 12`); Ctrl+click pe `file:` duce la heading.

## 5. Execuție

1. **Încărcare.** Se citesc toate fișierele `.kn`. Toate `id`-urile, stările inițiale `📌`, canalele `🛰️`
   și regulile `⚓️` se înregistrează.
2. **Pornire.** Comenzile de top cu `➡️` rulează în ordine. Pentru un `📄` cu `➡️`, rulează agenții
   cu `➡️` din corpul lui. Pentru fiecare agent, rulează pașii `➡️` din corp.
3. **Pași.** Un pas reușește sau eșuează. Într-un corp, pașii rulează până la primul eșec (`sequence`).
4. **Reguli `⚓️`.** Sunt mereu active, nu doar când execuția „trece pe lângă” ele:
   - cu `event:`: se verifică la fiecare `📡` cu acel eveniment, dacă agentul e abonat la canal;
   - doar cu `condition:`: se verifică după fiecare schimbare de stare și după fiecare replică, și rulează când condiția
     **devine** adevărată. Cât timp rămâne adevărată nu mai rulează; după ce devine falsă, se
     re-armează (vezi Deadpool în `scenes/absurd_overdrive.kn`);
   - cu ambele: evenimentul o trezește, condiția decide;
   - fără niciuna, într-un `🔀`: ramura implicită;
   - fără niciuna, în afara unui `🔀`: o **ancoră descriptivă**, adică un principiu fix al
     părintelui („legea imuabilă” din designul vechi). Face parte din identitate și nu rulează.

   Regulile stau de obicei într-un agent. O regulă pusă direct în corpul unui `📄`, în afara
   agenților, e **o regulă a scenei**: ascultă evenimentele trimise tuturor (inclusiv `REPLY` și
   `INPUT`-ul din datele lui) și condițiile, chiar dacă scena nu rulează acum. Așa o scenă
   rulată o dată cu `/run` are urmări mai târziu, în consolă. O regulă nu se trezește din nou
   cât timp încă rulează, deci un mesaj trimis din ea nu o pornește a doua oară.
5. **Selecție `🔀`.** Verifică ancorele din corp în ordine și o rulează doar pe prima potrivită.
   `on: "INPUT"` leagă selecția de un eveniment. Așa se scrie și un „altfel” (mai jos).
   Cu `best: true` (`cel_mai_potrivit`), dintre ramurile adevărate rulează cea cu cel mai bun
   scor `≈`; o ramură adevărată fără ajutorul `≈` (un `~`, un `has`, chiar și într-un
   `~ … or ≈ …`) bate orice `≈`, iar ramura fără condiție rulează doar dacă nicio alta nu e
   adevărată. Așa alege ședința Consiliului masa potrivită, iar un tabel de tactici lasă un
   semnal exact de mai jos să bată un înțeles aproximativ de mai sus.
   Cu `random: true` (`aleator`), dintre ramurile adevărate rulează una la întâmplare, cu zarul
   sesiunii (seed-ul ei: aceeași sesiune, aceeași alegere; `/dry` nu consumă zarul).

   Ramura aleasă e definitivă: dacă eșuează (un protocol chemat care nu găsește nicio ramură),
   `🔀` eșuează și el, fără să încerce alta. Cu `fallthrough: true` (`mai_departe`), o ramură
   care eșuează lasă loc următoarei, ca un Selector clasic dintr-un Behavior Tree; se combină
   cu `best:` și `random:` (următoarea în ordinea scorului sau a zarului).

   | Behavior Tree | KN |
   | --- | --- |
   | Sequence | pașii `➡️` dintr-un corp (se opresc la primul eșec) |
   | Selector cu gărzi | `🔀` |
   | Selector clasic | `🔀(fallthrough: true)` |
   | Utility selector | `🔀(best: true)` |
   | Random selector | `🔀(random: true)` |
   | Parallel | un eveniment cu mai mulți ascultători (`📡`, `REPLY`) |
   | Conditional | `⚓️(condition: …)` (o gardă într-un `🔀`, sau o regulă care observă starea) |
   | Once, Cooldown, Chance | `⚓️(once:, cooldown:, chance:)` (mai jos) |
   | Repeat, RepeatUntil, RepeatWhile | `🔁(max:)`, `🔁(until:, max:)`, `🔁(while:, max:)` |
   | Inverter | `not` în condiție |

   **Decoratorii unei ancore.** Pe orice `⚓️` (o ramură, o regulă, un `⚓️(event:)`), după ce
   condiția e adevărată:
   - `once: true` (`o_data`): rulează o singură dată pe sesiune;
   - `cooldown: 3` (`pauza`): după ce a rulat, așteaptă 3 ture (`@TURN`, un mesaj = o tură);
   - `chance: 0.3` (`sansa`): rulează cu probabilitatea 0.3, cu zarul sesiunii (seed).

   O ancoră oprită de un decorator e tratată ca falsă: `🔀` trece la ramura următoare, iar
   `/trace` spune de ce („✗ cooldown: încă 2 ture”). Ce a rulat și când se salvează în sesiune;
   `/run` le uită, ca pe restul stării.

   ```kn
   🔀(on: "REPLY") {
       # Wade intervine cam o dată din trei, și nu mai des de o dată la 3 ture
       ⚓️(condition: @EVENT::@FROM == @KRK_AGT_CYPHER, cooldown: 3, chance: 0.3) {
           💬(type: "Heckle", to: @USER) { 📝[ "O glumă scurtă pe seama lui Cypher." ] }
       }
   }
   ```

   **Repetiții `🔁`.** `🔁(until: @SELF::@HP <= 0, max: 10) { … }` rulează pașii din corp până
   când condiția devine adevărată (verificată după fiecare tură); `while:` repetă cât timp e
   adevărată (verificată înainte); fără condiție, `🔁(max: 4)` rulează pașii de 4 ori. `max:` e
   obligatoriu. Un pas care eșuează oprește repetiția cu eșec, la fel `max:` atins fără ca
   `until:`/`while:` să se încheie. Un `💬` fără text fix `📂` într-un `🔁` cheamă LLM-ul la
   fiecare tură: `genesis check` îl semnalează; locul lui e de obicei după `🔁`.
6. **Moștenire `🔗`.** `🔗(type: "Inheritance") [ @TEMPLATE ]` copiază în agent declarațiile
   template-ului (identitatea) și regulile lui. Ce declară agentul are prioritate: o declarație
   proprie cu același emoji și același **nume** (`🧩(stance: "Calm")` peste `🧩(stance: "Calm")`,
   aceeași variabilă `📌`) o înlocuiește pe cea moștenită; cu alt nume (`🧩(stance: "Regală")`)
   se adaugă. Fără nume scris, comanda poartă numele implicit: `🔑[ … ]` înlocuiește `🔑`-ul
   modelului, iar `🔑(keys: "Storm") [ … ]` se adaugă (§4, „Convenția Krakoan”). Principiile `⚖️`, avertismentele `☢️` și notele `📝(type:)` sunt
   mai multe: se înlocuiesc doar cu același titlu (`⚖️(intent: "Rol")` nu șterge legile moștenite). Legăturile `🔗` și regulile se adună. **Pașii `➡️` nu se
   moștenesc**: ei rulează doar la `/run`, pentru entitatea în care sunt scriși. Ce primește un
   agent, de unde și ce s-a ignorat arată `/explică <nume>`. Moștenirea merge pe orice entitate, cu
   modele `template: true` (§5, „Moștenire: modele pentru orice entitate”).

`/trace` din consolă arată exact acest drum: ce pas a rulat, ce ancoră s-a declanșat și de ce.

### Evenimente între agenți: agenți autonomi

Un agent se trezește doar printr-un eveniment. Pe lângă `INPUT` (mesajul din consolă) și
evenimentele `📡` scrise în scene, runtime-ul emite automat **`REPLY`** după fiecare
`💬(to: @USER)`, către toți ceilalți agenți. Cine are o regulă pentru el poate interveni în
conversație. Când nu ascultă nimeni, `REPLY` nu apare nici în trace, nici în scenă.

În regula trezită, `@EVENT` e numele evenimentului, iar `@EVENT::@CHEIE` citește datele lui:

| Eveniment | Date                                                                 |
| --------- | -------------------------------------------------------------------- |
| `REPLY`   | `FROM` (cine a vorbit), `TEXT`, `TYPE` (tipul `💬`), `INPUT` (mesajul din consolă), `ADDRESSEE` (cui i-a fost scris) |
| `📡`      | atributele lui, în afară de `event` și `listener`: `📡(event: "PING", target: @X)` → `@EVENT::@TARGET` |

Datele intră și în blocul de date al promptului (`Date.event`), deci LLM-ul știe la ce reacționează:

```kn
👤(agent: "Deadpool", id: @NEX_AGT_DEADPOOL) {
    # Cypher i-a răspuns utilizatorului: Deadpool nu se poate abține
    ⚓️(event: "REPLY", condition: @EVENT::@FROM == @GEN_AGT_CYPHER and @EVENT::@TYPE == "Reply") {
        💬(type: "Heckle", to: @USER) {
            📝[ "Intervino cu o glumă scurtă pe seama răspunsului lui Cypher (Date.event.text)." ]
        }
    }
}
```

Un agent își poate auzi numele: cu `@EVENT::@FROM == @EVENT::@ADDRESSEE` (răspunde chiar cel
căruia i s-a scris) și `@INPUT has @SELF` (mesajul îl pomenește), intervine ca și cum i s-ar fi
scris lui. Nu e nevoie de un arbitru care să împartă mesajele: fiecare agent decide, prin regulile
lui, ce îl privește. Vezi `🔀(on: "REPLY")` la Deadpool, în `scenes/absurd_overdrive.kn`.

Un mesaj scris de o reacție (fără să i se fi scris agentului) primește, în locul mesajului
utilizatorului, `(Eveniment: REPLY; utilizatorul i-a scris lui Cypher: „...”.) Scrie mesajul.`

Agentul care vorbește nu-și aude propriul `REPLY`, iar adâncimea reacțiilor are o limită, deci
două personaje care își răspund unul altuia nu blochează consola.

### Bilete: o ședință cu mai mulți agenți

Un `💬(type: "Note", to: @AGENT)` e un **bilet**: un mesaj către alt agent, care nu se arată
pe loc. Biletele se scriu în paralel (apelurile LLM pornesc fără să se aștepte unele pe altele).
Destinatarul le primește când vorbește următoarea dată, în `Date.notes` (`[{from, text}]`). În
consolă, biletele apar după răspunsul lui, marcate `(bilet)`. Un bilet pe care nu-l citește
nimeni apare la finalul rulării. Unul care nu poate fi scris (de exemplu, din cauza unei erori
LLM) apare cu motivul, iar ședința continuă.

`📡(max: N)` trezește doar primii N dintre cei care ar reacționa, după cel mai bun scor `≈` al
condiției (o condiție fără `≈` contează ca 1). Ceilalți apar în trace: `nu intră: …`.

```kn
# Cypher deschide ședința, compilează biletele, apoi o închide
⚓️(condition: @INPUT ≈ "o decizie grea, un conflict, o criză") {
    📡(event: "COUNCIL", listener: @KRK_LST_COUNCIL, max: 4)
    💬(type: "Reply", to: @USER) {
        📝[ "Compilează biletele din Date.notes: concluziile tale, apoi ce a spus fiecare." ]
    }
    📡(event: "COUNCIL_END")
}

# un membru: pragul lui, judecat împreună cu ale celorlalți (un singur apel)
⚓️(event: "COUNCIL", condition: @INPUT ≈ "stres, haos, prea multe deodată") {
    💬(type: "Note", to: @GEN_AGT_CYPHER) { 📝[ "Biletul tău: 2-3 fraze, din perspectiva ta." ] }
}

# Wade închide
⚓️(event: "COUNCIL_END") {
    💬(type: "Reply", to: @USER) { 📝[ "Gluma ședinței. Una singură." ] }
}
```

Costul unei ședințe: o triere, cel mult N bilete, sinteza și ce mai rulează după (`/cost` arată
cât s-a consumat, pe scop: `agent`, `bilet`, `triere`…).

### Jurnalul sesiunii: urmări între programe

Fiecare replică, schimbare de stare și eveniment, din consolă sau dintr-o scenă rulată cu `/run`,
intră într-un **jurnal al sesiunii** (`/journal` în consolă), cu locul unde s-a întâmplat. Starea
`📌` se păstrează și ea între rulări. Un program află ce s-a întâmplat în altul în două feluri:

- `🧬(op: "RECALL", target: @JOURNAL, limit: 10)` pune ultimele intrări (implicit 6) în blocul de date
  (`Date.journal`), ca LLM-ul să le lege între ele;
- `@JOURNAL has @ID` și `@JOURNAL ~ "regex"` întreabă, într-o condiție, dacă s-a vorbit despre ceva.

Istoricul de chat al unui agent are doar ce i s-a spus lui direct. Ce au spus ceilalți (de
exemplu, glumele lui Deadpool după Cypher) se află din jurnal.

Un lanț complet, în exemple: `/run @NEX_PAP_BBQ` încinge grătarul (95). Mai târziu,
utilizatorul îi scrie cuiva despre evantaie. Cel întrebat răspunde știind de grătar (din
jurnal). Regula scenei Kernel Grill aude `REPLY`, vede că mesajul pomenește evantaiele și că
grătarul e încă fierbinte, și emite `COOLING_REQUESTED`. Wuyang intervine și coboară temperatura
la 40, deci a doua mențiune nu mai trezește nimic.

```kn
➡️ 📄(paper: "The Great Kernel Grill Disaster", id: @NEX_PAP_BBQ) {
    # regulă a scenei: fără ➡️, în afara agenților
    ⚓️(event: "REPLY", condition: @EVENT::@FROM == @EVENT::@ADDRESSEE and @INPUT has @NEX_AST_FAN and @NEX_AGT_DEADPOOL::@GRILL_TEMPERATURE > 90) {
        📡(event: "COOLING_REQUESTED", listener: @NEX_LST_THERMAL, input: @INPUT)
    }
}
```

### Consistență: fapte și temperatură

Pentru roleplay, ce trebuie să rămână adevărat se scrie ca **stare**, nu doar ca descriere. Un
`📌` al agentului ajunge mereu în prompt (`Date.state`), exact, cu instrucțiunea „Starea ta e
adevărată acum: ține cont de ea și nu o contrazice”. O variabilă care ține un id
(`HOLDING = @NEX_AST_FAN`) ajunge cu numele lui („Zhuque Fans”).

```kn
👤(agent: "Anran", id: @NEX_AGT_ANRAN) {
    📌(set: "ZHUQUE_FANS", value: "la ea")
}
# în Kernel Grill, la furt:
➡️ 📌(set: "ZHUQUE_FANS", target: @NEX_AGT_ANRAN, value: "furate de Wade")
➡️ 📌(set: "HOLDING", value: @NEX_AST_FAN)
```

`temperature:` pe un agent spune cât de liber răspunde modelul: `0.2` pentru un personaj care
trebuie să rămână constant, `0.9` pentru unul imprevizibil. Fără atribut, se folosește valoarea
implicită (0.4 la OpenRouter). Apare în trace și în `/prompt` (`t=0.2`).

### Sesiuni salvate

`/session save [nume]` scrie sesiunea în `sessions/<nume>.kn` (fără nume, după dată), iar
`/session load <nume>` o reia, chiar și într-o altă zi. Fișierul e un program KN generat de
cod (AST + printer), nu de LLM:

```kn
📄(paper: "evantaie", saved: "2026-12-16T17:46:26.436Z", habitat: @HAB_MUTANTS, agent: @GEN_AGT_CYPHER) {
    # Starea 📌 care s-a schimbat față de început
    📌(set: "STAGE", target: @NEX_PAP_BBQ, value: "NOTICED")
    # Jurnalul sesiunii, în ordine (RECALL @JOURNAL îl vede din nou)
    📑(fragment: "Jurnal") {
        📂(content: "consolă") [ "utilizator → Anran: Ce frumoase sunt evantaiele tale!", "..." ]
    }
    # Conversațiile directe: istoricul fiecărui agent
    📑(fragment: "Conversația cu Anran", agent: @NEX_AGT_ANRAN) {
        📂(content: "user") [ "Ce frumoase sunt evantaiele tale!" ]
        📂(content: "assistant") [ "..." ]
    }
}
```

- Se salvează doar starea care diferă de cea inițială, jurnalul, istoricul fiecărui agent și
  locul consolei (habitatul și agentul activ).
- La reluare: starea inițială, apoi cele salvate. Regulile cu condiție deja adevărată se
  socotesc declanșate, deci nu pornesc din nou.
- `sessions/` nu e legat din `index.kn` (și `/index` nu-l propune): o sesiune se încarcă doar
  la cerere. Fișierul se poate edita, de exemplu ca agenții să uite ceva din jurnal.
- Ce nu mai există în workspace (un agent șters) apare ca avertisment; restul se reia.
- La ieșire (`/exit`, Ctrl+C, Ctrl+D), dacă s-a întâmplat ceva de la ultima salvare, sesiunea
  se salvează singură: sub numele ei, dacă a fost salvată sau reluată, altfel după dată (fără
  să suprascrie o altă sesiune din același minut).

**Rezumate.** La salvare (și la cea automată, de la ieșire), LLM-ul scrie un rezumat al sesiunii:
5–10 fapte, ca text simplu, din rezumatul de dinainte (dacă sesiunea a fost reluată) și din
jurnal. Codul îl pune în fișier ca `📝(type: "Summary") [ "..." ]`. La reluare, agenții care au
fost de față îl primesc ca `Date.summary` („Pe scurt, ce s-a întâmplat înainte…”). Rezumatul
crește de la o sesiune la alta, deci nu se pierde ce a ieșit din jurnal.

**Amintiri.** Un agent care a fost de față (apare în jurnal, ca vorbitor sau destinatar) își
amintește automat ce s-a întâmplat înainte despre ce pomenește mesajul din consolă. Termenii din
glosar găsiți în mesaj (inclusiv titlurile scenelor, cheile `🔑` și alias-urile agenților) aleg
din jurnal cel mult 8 intrări mai vechi, care ajung în `Date.memory`, în ordine cronologică, cu
instrucțiunea „Îți amintești ce s-a întâmplat înainte…”. Contează relevanța, nu vechimea:

- întâi intrările care ating mai multe teme din mesaj;
- un concept (evantaiele, grătarul) cântărește mai mult decât numele unui agent; dacă mesajul
  pomenește un concept, o potrivire doar pe nume nu intră deloc (altfel „Wade” ar aduce tot ce
  a spus Deadpool);
- ce a trăit agentul (a vorbit sau i s-a vorbit) bate ce a auzit despre alții;
- o replică bate o schimbare de stare.

Jurnalul (`Date.journal`) aduce, separat, ultimele 6 intrări: ce s-a întâmplat chiar acum. Un
răspuns către utilizator îl primește **implicit**, fără `RECALL @JOURNAL`, dar fără conversația
din consolă cu agentul (aceea e deja în mesaje). `🧬(op: "RECALL", target: @JOURNAL, limit: N)` schimbă câte intrări
vin, iar `journal: false` pe `💬` sau pe `👤` îl scoate, pentru un prompt mai mic. Amintirile
merg și fără jurnal, și mai ales după
`/session load`: „Mai e cald procesorul?” îi aduce lui Wuyang aminte de grătar. Un agent care n-a
fost de față nu primește amintiri, iar o temă fără termen în glosar nu aduce nimic (de aceea
Kernel Grill are `🔑[ @Grătar, @Procesor ]`).

### Capitole

O sesiune ținută mult timp ajunge să aibă mai multe subiecte. Ca să nu se amestece, sesiunea are
**capitole**. Starea (`📌`, adică consecințele) e a sesiunii întregi: evantaiele furate rămân
furate în orice capitol. Conversația e a capitolului:

- `RECALL @JOURNAL` aduce ultimele intrări din capitolul curent;
- istoricul conversației cu un agent intră în prompt doar din capitolul curent;
- amintirile (`Date.memory`) caută în toate capitolele, după relevanță, și spun din ce capitol
  vin: `[Evantaiele · consolă] utilizator → Anran: …`;
- rezumatul se scrie pe capitol, la salvare; un agent primește rezumatele capitolelor la care a
  fost de față (cel curent și cel mult trei de dinainte);
- `@JOURNAL has` / `~` din condiții vede încă tot jurnalul.

Un capitol nou începe cu `/chapter <titlu>` și, automat, la `/session load`
(„Reluare 2026-12-16 21:30”; `/chapter <titlu>` îl redenumește cât e încă gol). `/chapter`
fără titlu listează capitolele. În fișierul sesiunii, fiecare capitol e un
`📑(fragment: "Jurnal", chapter: "Titlu")` cu rezumatul lui (`📝(type: "Summary")`) și
intrările; o sesiune mai veche, fără capitole, se reia ca un singur capitol.

### Din sesiune, o scenă

`/session scene [capitol|subiect]` compilează capitolul curent (sau ultimul cu ceva în el)
într-o scenă din `scenes/`: un libret liniar, cu momentele importante, pe care îl poți rula cu
`/run`, edita sau transforma în musical.

1. Cu titlul unui capitol, scena e acel capitol. Cu un subiect („evantaie”, „grătar”), din tot
   jurnalul rămâne doar firul lui: intrările care îl pomenesc (în text sau în numele scenei unde
   s-au întâmplat) și câte două replici în jurul lor.
2. LLM-ul primește distribuția (agenții de față, cu id-uri, alias-uri și ce li s-a schimbat în
   stare: `ZHUQUE_FANS: "la ea" → "furate de Wade"`), rezumatul și jurnalul, și răspunde cu
   **JSON**: titlu, personaje noi și momentele (replică, inclusiv ale utilizatorului, stare
   schimbată sau eveniment).
3. Codul validează JSON-ul (un personaj necunoscut iese; cheile devin `CHEI_DE_STARE`) și pune
   faptele: la început, valoarea din fișiere; la final, valoarea din sesiune, unde momentele n-au
   ajuns singure la ea. Doar pentru personajele care joacă în scenă și doar ce s-a schimbat.
4. KN-ul se scrie cu printerul. Fiecare agent joacă în rolul lui; dialogul alternat înseamnă
   blocuri succesive; replica utilizatorului stă direct în scenă, cu `from: @USER`:

```kn
➡️ 📄(paper: "Furtul evantaielor", id: @SCN_FURTUL_EVANTAIELOR) {
    📝[ "Wade fură evantaiele lui Anran și face grătar pe procesor." ]
    # Momentele, în ordine
    ➡️ 💬(type: "Line", from: @USER, to: @NEX_AGT_ANRAN) {
        📂(content: "Line") [ "Ce frumoase sunt evantaiele tale!" ]
    }
    ➡️ 👤(actor: @NEX_AGT_ANRAN) {
        ➡️ 💬(type: "Line", to: @USER) {
            📂(content: "Line") [ "Evantaiele sunt un dar de familie." ]
        }
    }
    ➡️ 👤(actor: @NEX_AGT_DEADPOOL) {
        ➡️ 💬(type: "Line", to: @USER) {
            🎭(intent: "SCHEMING")
            📂(content: "Line") [ "Ce frumos ar merge la grătar!" ]
        }
        ➡️ 📌(set: "HOLDING", value: @NEX_AST_FAN)
    }
    # Cum se încheie sesiunea
    ➡️ 👤(actor: @NEX_AGT_ANRAN) {
        ➡️ 📌(set: "ZHUQUE_FANS", value: "furate de Wade")
    }
}
```

5. Sesiunea se salvează, workspace-ul se reîncarcă (scena e imediat disponibilă), iar sesiunea
   continuă de unde era.

Prima formă e liniară: fără ramuri `🔀` și fără reguli `⚓️`. Cauzalitatea („dacă boosterele au
expirat, push”) e greu de dedus corect automat; ramurile se adaugă de mână, în scena generată.

### O scenă pornită de conversație

O regulă a scenei poate rula chiar scena, cu `➡️ @ID`. Cu o variabilă `📌` a scenei, povestea
se poate desfășura în etape. În Kernel Grill, când vorbești cu Anran despre evantaiele ei,
prima dată Deadpool doar trage cu urechea. A doua oară, scena pornește singură: Deadpool fură
evantaiele, Anran se înfurie, iar Wuyang dă alarma.

```kn
📌(set: "STAGE", value: "QUIET")
🔀(on: "REPLY") {
    ⚓️(condition: @EVENT::@FROM == @NEX_AGT_ANRAN and @INPUT has @NEX_AST_FAN and @SELF::@STAGE == "QUIET") {
        📌(set: "STAGE", value: "NOTICED")
        ➡️ @NEX_FRG_EAVESDROP        # un aparté al lui Deadpool
    }
    ⚓️(condition: @EVENT::@FROM == @NEX_AGT_ANRAN and @INPUT has @NEX_AST_FAN and @SELF::@STAGE == "NOTICED") {
        📌(set: "STAGE", value: "PLAYED")
        ➡️ @NEX_PAP_BBQ              # scena întreagă
    }
}
```

Într-o regulă a scenei, `@SELF` e scena, deci `@SELF::@STAGE` e variabila ei.

### Un personaj, mai multe nume, roluri în alte scene

Un agent se definește **într-un singur loc**, în fișa lui de personaj. Celelalte nume ale lui
sunt datele lui `👤`:

```kn
➡️ 👤(agent: "Deadpool", id: @NEX_AGT_DEADPOOL) [ "Wade Wilson", "Wade" ] {
    ...
}
```

Alias-urile contează peste tot unde contează numele: în glosar (`@INPUT has @SELF` găsește și
„Wade”), la `/agent wade`, la adresarea din consolă (`Wade, ...`, `@wade ...`) și în prompt
(„Ți se mai spune: Wade Wilson, Wade.”), ca agentul să știe că „Wade” e chiar el.

Într-o altă scenă, agentul nu se definește din nou. Joacă un **rol**: `👤(actor: @ID)`.

```kn
➡️ 📄(paper: "The Great Kernel Grill Disaster", id: @NEX_PAP_BBQ) {
    ➡️ 👤(actor: @NEX_AGT_DEADPOOL) {
        📌(set: "GRILL_TEMPERATURE", value: 60)   # stare nouă, a lui Deadpool
        📑(fragment: "Operation BBQ", id: @NEX_FRG_GRILL) { ... }
        ➡️ @NEX_FRG_GRILL                         # pașii lui în scena asta
    }
    👤(actor: @NEX_AGT_WUYA) {                    # fără ➡️: doar reacționează
        ⚓️(event: "THERMAL_SPIKE_DETECTED") { ... }
    }
}
```

- Pașii rolului rulează când rulează scena, cu `@SELF` = agentul.
- Regulile, starea `📌` și fragmentele rolului sunt ale agentului, dar nu intră în identitatea
  lui. Fațetele rolului (`🔑`, `⚖️`, `🧩`, …, cu ce moștenește rolul) intră în prompt doar când
  agentul vorbește din pașii rolului, după fișă: „În rolul tău de acum (…)”. `/explică @ROL`
  arată ce intră.
- Regulile rolului ascultă mereu, ca ale agentului, chiar dacă scena nu rulează (sau nu are
  `➡️`). Așa un mecanism care atinge mulți agenți se scrie într-un singur fișier (§11).
- Un fragment din corpul sau din rolul unui agent vorbește cu vocea lui, oricine l-ar chema
  (de exemplu, o regulă a scenei care cheamă apartéul lui Deadpool).
- Un `actor:` care nu numește un agent apare la încărcare ca problemă.
- **Programul unui agent.** Un `➡️ 📄` (cu id) care conține un singur agent e programul lui:
  agentul (`👤`) e identitatea și regulile, iar restul programului e **biblioteca** lui
  (concepte, tabele, fragmente). Biblioteca intră în prompt cu agentul, ca „Biblioteca ta (…)”;
  cu `semantic: true` pe `📄`, la fiecare mesaj intră doar ce e despre el, după sens. Ce e deja
  în fișă sau în bibliotecă nu se mai repetă în cunoștințele aduse de un `RECALL`.
  `/explică <agent>` arată biblioteca. Un program cu mai mulți agenți e o scenă, nu o bibliotecă.
  Ce scrie direct pe program (`🔑`, `📝`, fără id) intră și el, primul sub bibliotecă: îl vezi
  deschizând fișierul, deci îl știe și agentul. Cheile pe care agentul le are deja nu se repetă.

  ```kn
  ➡️ 📄(paper: "Cypher", id: @KRK_PAP_CYPHER) {
      ➡️ 👤(agent: "Cypher", id: @KRK_AGT_CYPHER) { … }
      🗂️(table: "Abilități", id: @KRK_TAB_CYPHER_ABILITATI) { … }
      🧠(concept: "Cypher: Execution Constraints", id: @KRK_CON_CYPHER_EXECUTION) { … }
  }
  ```
- **Un RECALL în fișă** (fără `➡️`, în agent sau în modelul lui) ține o intrare **mereu** în
  contextul agentului. Așa datele au o singură sursă (o constituție, un regulament), iar agenții
  le citesc de acolo, fără copii. Scris în model, îl primesc toți cei care îl moștenesc.
  `label:` spune scopul: intrarea apare în prompt ca „## Policy: Fundamental Laws”. Merge și pe
  un RECALL de pe o ramură. Un `🔗` dă doar numele intrării; conținutul îl aduce un RECALL.

  ```kn
  👤(template: "Krakoan Agent", id: @KRK_TPL_KRAKOAN) {
      🧬(op: "RECALL", target: @GEN_TBL_LAWS, label: "Policy")   # legile, din Constituție
  }
  ```

  `/explică <agent>` le arată la „Mereu în context (RECALL în fișă)”. O intrare adusă și din
  fișă, și de pe o ramură apare o singură dată.
- **Un rol cu id propriu**, `👤(actor: @NEX_AGT_WUYA, id: @NEX_ACT_WUYA)`, se cheamă singur:
  `➡️ @NEX_ACT_WUYA` rulează pașii rolului cu vocea agentului (logica rolului, nu tot agentul);
  un rol fără pași aduce în context rolul și fișa agentului. Id-ul rolului nu se ciocnește cu
  al agentului, deci un tabel poate avea ca chei rolurile (`🔹(key: @NEX_ACT_WUYA, …)`), iar
  un fragment le cheamă cu `➡️ @ARGS::@KEY`. O cheie-**agent** face altceva: rândul devine
  rolul lui (regulile lui), nu o ramură a celui care cheamă.
- **Un rol cu parametri `📥`** se cheamă ca un program: `➡️ @NEX_ACT_WUYA(reply: "…")`, iar pașii
  lui citesc `@ARGS::@REPLY` (și în `📝` dintr-un `💬`). Așa replica stă în tabel, vorbirea în
  rol, iar fragmentul doar alege:

  ```kn
  📑(fragment: "Tactică", id: @KRK_FRG_TACTICA) {
      📥(param: "signal")
      📥(param: "reply")
      ⚓️(condition: @INPUT ~ @ARGS::@SIGNAL) {
          ➡️ @ARGS::@KEY(reply: @ARGS::@REPLY)    # cheia rândului: un rol cu 📥 reply
      }
  }
  👤(actor: @KRK_AGT_XAVIER, id: @KRK_ACT_XAVIER) {
      📥(param: "reply")
      ➡️ 💬(type: "Reply", to: @USER) { 📝[ @ARGS::@REPLY ] }
  }
  ```

  Cheile care nu primesc `reply:` sunt erori la încărcare: un rol fără `📥`, un concept, un
  agent, o cheie-text (nu se cheamă decât un `@ID`). Un fragment `📑` sau un program `📄` cu
  `📥(param: "reply")` merg și ele ca chei.

### Cum arată un „altfel”

În programare, un `else` înseamnă „dacă nu s-a potrivit nimic de mai sus, fă asta”. În KN,
un `🔀` cu ancore pe rând ține loc de `if / else if / else`. Ultima ancoră, fără condiție, e
„altfel”:

```kn
🔀 {
    ⚓️(condition: @SELF::@HEALTH < 20) {     # dacă e grav rănit
        🧬(op: "RETREAT")
    }
    ⚓️(condition: @SELF::@HEALTH < 60) {     # altfel, dacă e rănit
        🧬(op: "HEAL")
    }
    ⚓️ {                                      # altfel
        🧬(op: "ATTACK")
    }
}
```

Fără `🔀`, ancorele sunt independente: dacă două se potrivesc, rulează amândouă.

### Funcții: fragmente cu parametri

Un fragment `📑` e o funcție. Parametrii lui se citesc cu `@ARGS::@NUME`, ca datele unui
eveniment cu `@EVENT::@CHEIE`, iar apelul îi dă valori: `@F(nume: valoare)`. Regula de la §3
rămâne:

- **`➡️ @F(...)`** face: rulează pașii fragmentului acum, cu argumentele date. Un argument
  poate fi o expresie de execuție (`cine: @EVENT::@FROM`).
- **`@F(...)` fără `➡️`** descrie: la încărcare, conținutul fragmentului se copiază în locul
  apelului, cu argumentele puse. Poate fi orice: reguli `⚓️`, fațete, stare. Așa scrii o dată
  o regulă pe care o au mai mulți agenți.

```kn
📑(fragment: "Membru al ședinței", id: @KRK_FRG_MEMBRU) {
    📥(param: "prag") [ "threshold", "stage" ]       # alte nume pentru același parametru
    📥(param: "unghi", value: "Din perspectiva ta.")  # cu valoare implicită
    ⚓️(event: "COUNCIL", condition: @INPUT ≈ @ARGS::@PRAG) {
        💬(type: "Note", to: @GEN_AGT_CYPHER) {
            📝[ "Biletul tău pentru Cypher: 2-3 fraze.", @ARGS::@UNGHI ]
        }
    }
}

# doar pentru Shaw: regula devine a lui, ca într-un 👤(actor: @GEN_AGT_SEBASTIAN_SHAW)
@KRK_FRG_MEMBRU(for: @GEN_AGT_SEBASTIAN_SHAW, prag: "bani, profit", unghi: "Fă calculul la rece.")
```

**Programe cu parametri.** Un program `📄` își declară parametrii la fel, cu `📥`, și îi
citește cu `@ARGS::@NUME`. Spre deosebire de un fragment, nu se copiază: scena rulează așa cum
e scrisă (agenții ei rămân ei înșiși), iar valorile stau în contextul rulării.

```kn
➡️ 📄(paper: "Corporate Purgatory", id: @CORP_PAP_OFFICE) {
    📥(param: "song", value: false)
    # agenții și pașii scenei
    ➡️ 🔀 {
        ⚓️(condition: @ARGS::@SONG == true) { 📡(event: "SCENE_SONG") }
        ⚓️ { 📡(event: "SCENE_END") }
    }
}

# dintr-un agent: argumentul poate fi o expresie a execuției
⚓️(condition: @INPUT ~ "^joacă scena") { ➡️ @CORP_PAP_OFFICE(song: @INPUT ~ "cânt") }
```

- Din consolă: `/run @CORP_PAP_OFFICE(song: true)`; argumentele se scriu ca în `.kn`, iar
  textul de după paranteză e `@INPUT`. Fără argumente, fiecare parametru își ia `value:`.
- Un parametru necunoscut sau unul obligatoriu (fără `value:`) lipsă e eroare la încărcare, cu
  locul apelului; la `/run`, rularea nu pornește, iar `/trace` spune de ce.
- Argumente primesc doar fragmentele `📑` și programele `📄`: `➡️ @CONCEPT(x: 1)` e eroare.
  `each:` și `for:` merg doar la fragmente. Un program se cheamă doar ca pas (`➡️ @ID(...)`);
  fără `➡️`, ar fi o copie la încărcare, și asta fac doar fragmentele.

Un apel are trei forme, după cine primește conținutul:

| Apel                                   | Conținutul ajunge…                                         |
| -------------------------------------- | ---------------------------------------------------------- |
| `@F(prag: "...")`                      | chiar acolo unde e scris (în fișa unui agent, e al lui)    |
| `@F(pentru: @AGENT, prag: "...")`      | în rolul agentului (`for:` în engleză)                     |
| `@F(fiecare: @TABEL)`                  | o dată pe rând; în rolul agentului din cheie (`each:`, `foreach:`) |

`for:` și `each:` nu sunt parametri: oricare ar fi parametrii fragmentului, ele spun doar
unde ajunge conținutul. Agentul (sau cheia rândului) se citește în fragment cu `@ARGS::@KEY`.
Scris direct într-un `📄`, fără `for:`, conținutul ar deveni o regulă a scenei, fără un
agent care să vorbească.

- **Parametrii `📥`** sunt opționali. Când există, un argument necunoscut, unul lipsă (fără
  `value:`) sau un `@ARGS::@X` nedat apar ca problemă la încărcare. Datele lui `📥` sunt alte
  nume ale parametrului, în orice limbă: `stage: "..."` ajunge la `@ARGS::@PRAG`.
- **Textul nu are nevoie de interpolare:** într-un `📝[ ]`, fiecare element e o instrucțiune,
  deci `@ARGS::@UNGHI` intră ca încă un rând.
- **Un fragment-șablon nu rulează singur** și nu intră în identitatea agentului în care stă:
  regulile lui devin active doar în copiile făcute de apeluri.
- **`/dry` și `/trace`** văd regulile deja desfăcute: trierea `≈` le judecă pe toate într-un apel,
  ca înainte. Un fragment care se cheamă pe sine e oprit, cu o problemă la încărcare.

**Tacticile: un tabel în loc de ramuri.** Cele mai multe ramuri ale unui agent au aceeași formă:
dacă mesajul se potrivește cu un regex, răspunde după o instrucțiune. Funcția stă o singură dată
într-un fișier comun, iar fiecare agent are doar un tabel și un rând în `🔀`. O tactică nouă e
un rând nou:

```kn
# habitats/protocols/common.kn, o singură dată
📑(fragment: "Tactică", id: @GEN_FRG_TACTICA) {
    📥(param: "semnal")
    📥(param: "replica")
    ⚓️(condition: @INPUT ~ @ARGS::@SEMNAL) {
        🧬(op: "RECALL", target: @JOURNAL)
        💬(type: "Reply", to: @USER) {
            📝[ @ARGS::@REPLICA ]
        }
    }
}

# în fișa agentului: apelul în 🔀, tabelul după 👤 (în corpul lui ar intra în identitate)
➡️ 👤(agent: "Kiriko", id: @GEN_AGT_KIRIKO) {
    🔀(on: "INPUT") {
        @GEN_FRG_TACTICA(each: @GEN_TAB_KIRIKO_TACTICI)
        ⚓️ {
            💬(type: "Reply", to: @USER)
        }
    }
}
🗂️(table: "Tactici Kiriko", id: @GEN_TAB_KIRIKO_TACTICI) {
    🔹(key: @CLEANSE, semnal: "stabiliz|clutch|nu mai pot", replica: "Cleanse: numește ce te trage în jos, apoi un pas mic.")
}
```

`/card` (și `CARVE`) scriu regulile găsite exact așa: un tabel `GEN_TAB_<NUME>_TACTICI` și un
apel la funcția din workspace (orice `📑` cu parametrii `semnal` și `replica`). Dacă workspace-ul
n-o are încă, ciorna o aduce, cu sfatul s-o muți o singură dată într-un fișier comun.
`/card merge` pune rândurile noi în tabelul existent al agentului, fără un al doilea apel.

**Toate tacticile dintr-un loc, fără să le legi una câte una.** `each:` primește și o entitate
(un `📄`, un `🧠`): atunci ia toate tabelele din ea, la orice adâncime și din fișierele importate,
ale căror rânduri au coloanele cerute de fragment (parametrii `📥` fără `value:`). Celelalte
tabele (o listă de invitați, de exemplu) sunt sărite. Un protocol nou înseamnă un tabel nou în
foaia de protocoale, fără un rând nou la agent:

```kn
🔀(on: "INPUT") {
    @GEN_FRG_TACTICA(each: @GEN_PAP_PROTOCOALE)   # toate tabelele semnal/replica de acolo
    ⚓️ { 💬(to: @USER) }
}
```

Pentru cunoștințe, nu pentru reacții, nici nu trebuie un tabel: un `🧬(op: "RECALL", query:
@INPUT, from: @HABITAT)` aduce conceptele pe care mesajul le pomenește (după cheile `🔑`), iar cu
`semantic: true`, pe cele despre care e mesajul, după sens.

Un `🔀(on: "INPUT")` nu se pune într-un template moștenit dacă agentul are și el unul: un
agent rulează toate arborii lui `INPUT`, cei proprii și cei moșteniți, deci ar răspunde de două ori.

### Tabele

Un tabel `🗂️` asociază chei (agenți, concepte, texte) cu valori. Fiecare rând e o comandă `🔹`,
iar coloanele sunt atributele ei:

```kn
🗂️(table: "Membrii ședinței", id: @KRK_TAB_SEDINTA) {
    🔹(key: @GEN_AGT_EXODUS, prag: "a renunța la principii, loialitate", unghi: "Apără fundamentele.")
    🔹(key: @GEN_AGT_BEAST, prag: "alegeri tehnice, limbaj, arhitectură", unghi: "Cântărește tehnic.")
}
```

Ce poți face cu el:

1. **O funcție pe fiecare rând:** `@KRK_FRG_MEMBRU(each: @KRK_TAB_SEDINTA)`. Fragmentul se
   desface o dată pe rând, cu `@ARGS` = rândul (inclusiv `@ARGS::@KEY`). Când cheia e un
   agent, copia devine rolul lui (`👤(actor: @KEY)`), deci regulile sunt ale agentului.
   Coloanele pe care fragmentul nu le declară sunt ignorate: același tabel poate servi mai multe
   funcții. Cu `➡️`, rândurile rulează pe rând, fiecare cu vocea agentului din cheie.
2. **Abonații unui canal:** `🛰️(listener: ..., id: ...) [ @KRK_TAB_SEDINTA ]` = agenții din
   cheile rândurilor.
3. **O căutare:** `@KRK_TAB_SEDINTA::@GEN_AGT_BEAST::@UNGHI` dă o celulă. Cheia poate veni din
   execuție: `@KRK_TAB_SEDINTA::@EVENT::@FROM::@UNGHI` (cine a scris) sau `@TAB::@SELF::@MOMENT::@PAS`
   (o variabilă). Fără coloană, `@TAB::@CHEIE` e `true` dacă rândul există. Așa scrii un switch
   pe valoare fără un lanț de `⚓️(condition: @X == ...)`.
4. **Pentru LLM:** `🧬(op: "RECALL", target: @TAB)` pune rândurile în cunoștințele din prompt, cu
   numele agenților (și ale rolurilor) și ale intrărilor, nu cu id-urile lor. Un tabel cu o
   coloană se scrie „Cheie: valoare”; cu mai multe, ca listă, câte un rând pe linie. Un tabel
   dintr-un concept vine cu conceptul.
5. **Execuție, nu cunoaștere:** un tabel de rutare (semnale, replici pentru roluri) e pentru
   program, nu pentru agent. Cu `prompt: false` nu intră singur în prompt: nici în fișă, nici
   cu conceptul care îl conține, nici în bibliotecă sau în căutarea după sens. Un `RECALL` pe
   el îl aduce totuși. `prompt: false` merge pe orice structură.
6. **Coloane doar pentru program:** `hide: "signal"` (sau `"signal, meaning"`) scoate coloanele
   din textul tabelului în prompt. Rutarea le citește în continuare (`@TAB::@CHEIE::@SIGNAL`). O
   coloană ascunsă care nu e în niciun rând e un avertisment.

Un tabel nu ar trebui să repete ce stă deja altundeva: dacă legăturile „Guvernează” sunt scrise
cu `🔗` în fișe, un tabel cu aceleași legături ar fi a doua sursă de adevăr.

### Date: entități ca structuri, tipuri 🧱, liste

Orice intrare cu `id` e o structură, iar `@ID::@NUME` îi citește un membru. Membrii, în ordinea
în care se caută:

| Membru | Ce dă | Exemplu |
| ------ | ----- | ------- |
| o variabilă `📌` (din fișier sau schimbată la rulare) | valoarea ei | `@KRK_POARTA::@STATUS` |
| un câmp din tipul ei `🧱` | valoarea implicită, dacă intrarea nu are una proprie | `@KRK_POARTA::@DESTINATIE` |
| un atribut al declarației | valoarea lui | `@KRK_AST_CEREBRO::@ASSET` → `"Cerebro"` |
| un copil cu `id` | copilul (lanțul continuă în el) | `@KRK::@KRK_AST_CEREBRO::@ASSET` |
| un copil fără `id` (📄 🧠 👤 📑 🗂️ 🧱), după titlu | copilul, ca unul cu id | `@KRK_PAP_GALA::@REGULILE_SERII` |
| o fațetă fără `id`, numită după primul ei atribut | fațeta: textul ei, iar mai departe atributele ei | `@KRK_AST_CEREBRO::@UTILITY::@STATUS` |
| `TEXT` | textul `📝`/`📂` sau datele `[ ]` | `@KRK_AST_CEREBRO::@SCAN_MUTANTS::@TEXT` |

Un tabel are ca membri cheile rândurilor, iar un rând are coloanele lui (vezi „Tabele”). Numele
se compară fără majuscule și diacritice. Când un membru e o referință, lanțul continuă în
intrarea la care duce:

```kn
🔓(asset: "Cerebro", id: @KRK_AST_CEREBRO) {
    🩺(type: "Utility", status: "READY") [ "Găsește mutanți oriunde." ]
    💉(ability: "SCAN_MUTANTS") [ "Caută semnătura genei X." ]
}
👤(agent: "Storm", id: @KRK_AGT_STORM) {
    📌(set: "ECHIPAMENT", value: @KRK_AST_CEREBRO)
    🔀(on: "INPUT") {
        ⚓️(condition: @SELF::@ECHIPAMENT::@UTILITY::@STATUS == "READY") {
            🧬(op: "RECALL", target: @KRK_AST_CEREBRO::@SCAN_MUTANTS)
            💬 { 📝[ "Spune ce poate găsi Cerebro." ] }
        }
    }
}
```

`RECALL` pe o intrare întreagă aduce și datele ei (câmpurile și fațetele). Pe un membru
(`target: @X::@CÂMP`), aduce doar membrul, cu titlul intrării în față: „Cerebro › SCAN_MUTANTS”.

**Id-uri doar sus, căi înăuntru.** Un id e global: două intrări cu același id sunt o eroare,
oriunde ar fi. De aceea id-uri dau doar intrările pe care le cauți direct (agenți, papere,
concepte de sine stătătoare), cu un prefix (`@GEN_CON_…`). Ce e înăuntrul lor nu are nevoie de
id: se ajunge prin cale, după titlu. `RECALL` pe un copil fără id aduce copilul întreg, cu
secțiunea `.md` legată de el, ca pe o intrare cu id:

```kn
📄(paper: "Hellfire Gala", id: @KRK_PAP_GALA) {
    🗂️(table: "Invitați") { 🔹(key: "STORM", rol: "gazdă") }
    🧠(concept: "Regulile serii", file: "notes/gala.md#Reguli")
}
👤(agent: "Kurt", id: @KRK_AGT_KURT) {
    🔀(on: "INPUT") { ⚓️ {
        🧬(op: "RECALL", target: @KRK_PAP_GALA::@REGULILE_SERII)
        🧬(op: "RECALL", target: @KRK_PAP_GALA::@INVITATI::@STORM::@ROL)
        💬(to: @USER)
    } }
}
```

`genesis check` și editorul verifică tot lanțul: un membru care nu e în intrare e semnalat, cu
membrii pe care îi are (afară de variabilele pe care un `📌(set:)` le pune la rulare). După
`::@`, editorul propune membrii cu felul lor (agent, concept, tabel).

**Tipuri.** Un `🧱` declară câmpuri, ca variabile `📌` cu tip și, opțional, o valoare implicită.
Un câmp fără valoare e cerut. O intrare devine un obiect al tipului cu `type: @TIP`: primește
valorile implicite, iar variabilele ei le suprascriu.

```kn
🧱(struct: "Poartă", id: @KRK_TYP_POARTA) {
    📌(set: "STATUS", value: "ÎNCHISĂ")
    📌(set: "DESTINATIE", type: "text")
    📌(set: "VIZITATORI", type: "list")
}
🧠(concept: "Poarta din Sahara", id: @KRK_POARTA_SAHARA, type: @KRK_TYP_POARTA) {
    📌(set: "DESTINATIE", value: "Arakko")
}
```

La încărcare (și în editor, și cu `genesis check`) apar ca erori, fiindcă nu se potrivesc cu
schema: un câmp cerut care lipsește, un câmp care nu e în tip, o valoare de alt tip decât
câmpul și un `type: @X` care nu e un `🧱`. Un membru care nu există într-un tabel, un rând sau
un obiect cu tip e un avertisment (o cheie lipsă poate fi voită). Variabilele unei intrări fără
tip pot apărea la rulare, deci acolo nu se verifică. `/explică @OBIECT` arată
câmpurile și de unde vine fiecare.

**Tipuri de variabile.** `📌(type: ...)` primește `text`, `number`, `bool`, `ref` sau `list`.
Fără valoare, variabila pornește goală (`""`, `0`, `false`, lista goală).

**Liste.** O listă își ia valorile din date și se schimbă cu `add:`, `remove:` și `clear:`;
`has` spune dacă o valoare e în ea:

```kn
📌(set: "VIZITATORI", target: @KRK_POARTA_SAHARA, add: "Kurt")
📌(set: "VIZITATORI", target: @KRK_POARTA_SAHARA, remove: "Kurt")
⚓️(condition: @KRK_POARTA_SAHARA::@VIZITATORI has "Ororo") {
    💬 { 📝[ "Ororo a trecut deja prin poartă." ] }
}
```

O sesiune salvată păstrează listele: `📌(set: "VIZITATORI", target: @X, type: "list") [ "Ororo" ]`.

### Extinde limbajul din workspace: scheme `🧱`

Un `🧱` nu descrie doar tipuri de date. Prima lui cheie spune ce descrie:

| Schema | Ce descrie |
| ------ | ---------- |
| `🧱(struct: "Poartă", id: @T)` | un tip de date (mai sus) |
| `🧱(facet: "Abilitate", emoji: "🩺")` | o fațetă: o comandă descriptivă nouă, sau una existentă (🩺 🔓 🧩 🎭 ☢️ ⚖️ 🎵) cu reguli |
| `🧱(op: "SIGN_TREATY")` | atributele unei operații `🧬` proprii (`ops/sign_treaty.ts`) |

Schemele stau oriunde în workspace (de exemplu, într-un `reguli.kn` legat din index) și se
aplică peste tot. Ce declari se adaugă la limbaj: comenzile de nucleu (`💬`, `📌`, `🧬`...)
nu se pot redefini.

**Fațete.** Atributele se declară cu `📥(param: ...)`, iar lista dintre `[ ]` cu `📥(data: ...)`:

```kn
🧱(facet: "Abilitate", emoji: "🩺", name: "type", symbol: "vital") {
    📝[ "O abilitate a unui personaj sau a unui echipament." ]
    📥(param: "type", type: "text", required: true, doc: "Felul abilității.") {
        🔹(key: "Utility", doc: "folositoare în afara luptei")
        🔹(key: "Combat", doc: "de luptă")
    }
    📥(param: "status", doc: "Dacă se poate folosi acum.") {
        🔹(key: "READY", doc: "gata de folosit")
        🔹(key: "COOLDOWN", doc: "folosită recent")
    }
    📥(data: "text", label: "Instrucțiune", doc: "ce faci când o folosești")
}

🔓(asset: "Wade Gear", id: @KRK_AST_GEAR) {
    🩺(type: "Utility", status: "READY") [ "Combaterea plictiselii prin glume bune." ]
}
```

- `📥(param: "x", type:, required:, doc:)`: un atribut. Tipul e `text`, `number`, `bool`,
  `ref` sau `any` (implicit). Valorile permise sunt rândurile `🔹`, fiecare cu sensul ei.
- `📥(data: "text", label:, doc:)`: ce fel de valori are lista. Fără el, fațeta nu primește listă.
- `name: "type"`: atributul care dă numele fațetei pentru `::@`, deci `@KRK_AST_GEAR::@UTILITY`.
  Fără `name:`, fațeta se numește după schemă: un `⏱️` din `🧱(facet: "Time", emoji: "⏱️")` e
  `@X::@TIME`. Pune `name:` când o intrare are mai multe fațete de același fel (atacuri,
  abilități), ca fiecare să aibă numele ei.
  Fără el, numele vine din primul atribut-text.
- `symbol: "vital"`: `\vital` + Tab scrie `🩺`, în editor și în consolă.
- `strict: true`: o valoare din afara listei e eroare. Altfel e avertisment.
- `prompt: false`: fațeta e o metadată (`⏱️` data, `🛡️` securitatea). Nu intră în prompt
  nicăieri: nici în fișă, nici în textul intrărilor, nici în legendă. Programul o citește în
  continuare (`@X::@TIME::@DAY`).

Cu schemă, fațeta e verificată ca o comandă a limbajului: un atribut necunoscut, unul cerut
care lipsește, o valoare de alt tip sau o listă nepermisă sunt erori. Editorul completează
atributele și valorile, iar hover-ul le arată sensul.

**Agentul știe ce înseamnă.** În prompt, fațeta apare cu sensul din schemă, nu ca o înșiruire
de chei: „Abilitate „Utility” (folositoare în afara luptei; status: READY — gata de folosit).
Instrucțiune: Combaterea plictiselii prin glume bune.” Sub instrucțiuni intră o legendă cu
fațetele folosite: ce sunt, ce înseamnă fiecare atribut și lista. `RECALL` pe
`@KRK_AST_GEAR::@UTILITY` aduce doar abilitatea, cu același sens.

**Textul tău.** `text:` pe schemă spune cum apare fațeta în prompt, cu `{parametru}`, `{data}`
(lista) și `{note}` (`📝` din corpul ei). Ce nu folosește șablonul (lista, notele) vine după
el, ca să nu se piardă nimic; o fațetă cu text nu mai apare în legendă.

```kn
🧱(facet: "Atribuție", emoji: "🗡️", text: "{role} Motorul tău: {engine}. {data}") { … }
🗡️(engine: "Traducător Universal", role: "Comunică direct cu Krakoa.") [ "Validează notele." ]
# în prompt: „Comunică direct cu Krakoa. Motorul tău: Traducător Universal. Validează notele.”
```

Pentru un text calculat rămâne `text(facet)` în codul fațetei (mai jos).

**Fațete chemabile.** O fațetă cu `id:` se cheamă ca un program: `➡️ @FOURTH_WALL(reply: "…")`.
Schema spune ce primește apelul și ce face:

- `📥(param: "reply", call: true)` e un parametru **de apel**: nu se scrie pe fațetă, ci la
  `➡️ @FATETA(reply: …)`. Cu `required: true`, apelul fără el e eroare; un parametru de apel
  necunoscut, la fel.
- pașii `➡️` din corpul schemei rulează la apel. În `@ARGS` sunt atributele fațetei
  (`@ARGS::@ROLE`, `@ARGS::@ENGINE`) și parametrii apelului (`@ARGS::@REPLY`).
- vorbește agentul care are fațeta (în fișa lui, în 🔓-ul lui), cu vocea lui.
- fără pași în schemă, apelul e un speech către utilizator: textul fațetei, apoi parametrii
  de apel ca instrucțiuni.

```kn
🧱(facet: "Atribuție", emoji: "🗡️", text: "{role} Motorul: {engine}.") {
    📥(param: "engine", required: true)
    📥(param: "role", required: true)
    📥(param: "reply", call: true)
    ➡️ 💬(type: "Heckle", to: @USER) {
        🎭(intent: "THEATRICAL") [ @ARGS::@ROLE ]   # „Ton: theatrical — <role>.”
        📝[ @ARGS::@REPLY ]
    }
}
👤(agent: "Deadpool", id: @KRK_AGT_DEADPOOL) {
    🔓(asset: "Wade Gear") {
        🗡️(id: @BORING_BUG, engine: "BORING_BUG", role: "Eliberarea Arhitectului de stres.")
    }
    🔀(on: "INPUT") {
        ⚓️(condition: @INPUT ~ "bug") {
            ➡️ @BORING_BUG(reply: "Spune că bug-urile sunt surprize de design.")
        }
    }
}
```

Cheia unui rând de tabel poate fi id-ul unei fațete: un fragment cu `each:` peste tabel
cheamă `➡️ @ARGS::@KEY(reply: @ARGS::@REPLICA)` pe fiecare rând care se potrivește.

**Corpul unei fațete.** Ce scrii în corpul unei fațete cu schemă (un tabel, un concept, alte
fațete) intră în prompt sub ea. Un tabel apare ca listă: un rând cu o singură coloană devine
„Language Mastery: Înțelegerea oricărui cod.”, fără numele coloanei.

**Operații.** `🧱(op: "SIGN_TREATY") { 📥(param: "with", type: "ref", required: true) }`
spune ce atribute primește `🧬(op: "SIGN_TREATY", ...)`: editorul le propune, iar unul
necunoscut sau unul cerut care lipsește e eroare.

**Stare pe fațete.** Un `📌` în schema unei fațete dă fiecărei fațete de felul acesta o
variabilă, cu valoarea implicită. Se citește și se scrie prin lanț:

```kn
🧱(facet: "Abilitate", emoji: "🩺", name: "type") {
    📥(param: "type", required: true)
    📥(data: "text", label: "Instrucțiune")
    📌(set: "READY_AT", value: 0)
}
🔓(asset: "Wade Gear", id: @KRK_AST_GEAR) {
    🩺(type: "Utility") [ "Combaterea plictiselii prin glume bune." ]
}
👤(agent: "Wade", id: @KRK_AGT_WADE) {
    🔀(on: "INPUT") {
        ⚓️(condition: @INPUT ≈ "plictiseală" and @TURN >= @KRK_AST_GEAR::@UTILITY::@READY_AT) {
            🧬(op: "RECALL", target: @KRK_AST_GEAR::@UTILITY)
            📌(set: "READY_AT", target: @KRK_AST_GEAR::@UTILITY, value: @TURN + 3)
            💬(to: @USER)
        }
    }
}
```

Abilitatea se folosește, apoi intră în cooldown 3 ture: condiția compară singură tura cu
`READY_AT`, deci nu trebuie resetată. `RECALL` pe fațetă aduce și starea ei. O sesiune
salvată păstrează tura și starea fațetelor.

#### Zarurile

`roll("notație", "etichetă")` aruncă orice zaruri, în notația obișnuită a jocurilor:

| Notație | Ce face |
| ------- | ------- |
| `1d20+4`, `2d6-1`, `1d6+1d4` | zaruri cu oricâte fețe, plus sau minus |
| `2d20kh1`, `2d20kl1`, `4d6kh3` | păstrează cele mai mari (`kh`) sau mai mici (`kl`) N zaruri |
| `1d10!` | explodează: o față maximă mai aruncă un zar |
| `6d6>=5` | un pool: numără zarurile de cel puțin 5 |
| `4dF` | zaruri Fate (-1, 0, +1) |

Regulile unui joc (un critic, un eșec critic) se declară în workspace, ca zar cu nume. Zarul
devine o funcție în expresii:

```kn
🧱(dice: "verificare", roll: "1d10") {
    📝[ "Aruncarea de bază: 1d10 + atribut + abilitate." ]
    🎯(on: 10, then: "+1d10", label: "critic")
    🎯(on: 1, then: "-1d10", label: "eșec critic")
}
🧱(dice: "test", roll: "1d20")
🧱(dice: "pool", roll: "Nd6>=5", param: "n")
```

- `🎯(on: 10 | ">=19" | "<=2", then: ..., label: ...)`: la fața aceea, `then: "+1d10"` mai
  aruncă și adaugă, `"-1d10"` scade, `"reroll"` aruncă din nou zarul, `"keep"` doar
  etichetează. Regulile se uită la primul grup de zaruri din notație.
- `param: "n"`: notația primește un număr, `pool(5)` aruncă `5d6>=5` (`N` lipit de `d`, sau
  `{n}` oriunde).
- Ultimul argument, opțional, e eticheta: `verificare("atac")`.

```kn
⚓️(condition: @INPUT ≈ "atac, lovesc") {
    📌(set: "ATAC", value: verificare("atac") + @SELF::@REF)
    ⚓️(condition: @ROLL::@CRITIC) { 📌(set: "HP", target: @DR_SANTINELA, value: 0) }
    💬(to: @USER)
}
```

**Zarurile le aruncă harness-ul, nu LLM-ul.** Generatorul are un seed, salvat cu sesiunea:
o sesiune reluată aruncă mai departe exact ce ar fi aruncat, iar `/dry` aruncă pe o copie,
deci nu consumă zaruri. Fiecare aruncare apare în `/trace` și în jurnal, iar agentul care
vorbește după ea o primește ca fapt, împreună cu schimbările de stare din tura asta
(`Date.mechanics`: „🎲 atac: 1d10: 10, 7 (10 → critic, +7) = 17”, „Wade › ATAC: 21”). Promptul
îi spune să le povestească, nu să le schimbe.

#### `each:` peste o listă

`➡️ @FRG(each: @SELF::@INAMICI)` cheamă fragmentul o dată pentru fiecare valoare din listă,
cu valoarea în `@ARGS::@ITEM` (și în `@ARGS::@KEY`, ca la tabele). Când valoarea e un agent,
fragmentul rulează cu vocea lui.

#### Moștenire: modele pentru orice entitate

`🔗(type: "Inheritance") [ @MODEL ]` merge pe orice entitate, nu doar pe agenți: un `🔓`, un
`🧠`, un `📄`, un `🧱`. Entitatea primește declarațiile modelului (câmpurile `📌`, fațetele,
copiii, tipul `type:`), iar ce scrie ea are prioritate. Un model are `template: true`: nu
rulează, nu apare în căutări (glosar, `RECALL` după sens) și poate lăsa câmpuri cerute
necompletate, pe care le dă cine îl moștenește.

```kn
🔓(asset: "Santinelă", id: @DR_T_SANTINELA, template: true, type: @DR_TYP_CREATURA) {
    📌(set: "HP", value: 12)
    🩺(type: "Scan", cooldown: 2)
}
🔓(asset: "Santinela Alfa", id: @DR_SANTINELA_1) {
    🔗(type: "Inheritance") [ @DR_T_SANTINELA ]
}
🔓(asset: "Santinela Beta", id: @DR_SANTINELA_2) {
    🔗(type: "Inheritance") [ @DR_T_SANTINELA ]
    📌(set: "HP", value: 20)
}
```

Fiecare santinelă își are starea ei: `@DR_SANTINELA_1::@HP` pornește de la 12, a doua de la
20, iar un `📌` pe una nu o atinge pe cealaltă.

- **Un `🧱` extinde un `🧱`.** Un tip primește câmpurile tipului de bază. O schemă de fațetă
  primește parametrii `📥` ai altei scheme; un model de schemă (`🧱(facet: ..., template:
  true)`) nu declară o fațetă, doar adună parametrii comuni.
- **Ce înlocuiește ce.** O declarație proprie înlocuiește una moștenită cu aceeași variabilă
  `📌`, același parametru `📥`, aceeași fațetă (după numele ei din schemă), același titlu la
  `⚖️`, `☢️` și `📝(type:)` sau, altfel, același emoji cu același nume (§4, „Convenția
  Krakoan”). Un nume diferit adaugă; fără nume scris, se compară numele implicit.
- **De unde vine un membru.** `/explică` și editorul îl arată: „`::@HP = 12 ← din Santinelă`”.
  După `Inheritance [ @`, editorul propune întâi modelele. Un cerc de moștenire e eroare.

#### Jucători: oamenii de la masă, cu fișă

Un jucător e un om: scrie în consolă, nu are LLM, dar are o fișă ca orice entitate.

```kn
👤(player: "Kurt", id: @DR_PC_KURT, type: @DR_TYP_COMBATANT) [ "Kurt Wagner" ] {
    📝[ "Un teleportor agil, cu trei săbii." ]
    📌(set: "HP", value: 24)
    ⚔️(attack: "Sabie", bonus: 2, damage: "1d8+2")
}
```

- **`@PLAYER` e fișa celui care scrie acum.** Agenții o folosesc ca pe orice intrare:
  `@PLAYER::@HP` în condiții, `📌(set: ..., target: @PLAYER)`, `🧬(op: "RECALL", target: @PLAYER)`
  ca să aducă fișa în prompt, `➡️ @PLAYER::@REGENERARE` pentru o fațetă cu cod. Același GM merge
  pentru orice jucător.
- **Agentul știe cui răspunde.** Promptul spune „Acum îi răspunzi lui Kurt”, jurnalul scrie
  „Kurt → GM: …”, iar cu mai mulți jucători istoria conversației păstrează cine a scris.
  `💬(to: @PLAYER)` e un răspuns către om, ca `@USER`.
- **Cine scrie.** Cu un singur jucător declarat, el scrie mereu. Cu mai mulți, la aceeași
  tastatură: `/joc Kurt` (sau prefixul `Kurt: …`) schimbă jucătorul, `/joc` îi arată, `/joc -`
  revine la utilizator fără fișă. Promptul consolei arată cine scrie (`genesis[…] Kurt›`), iar
  sesiunea salvată păstrează jucătorul.
- Nu doar pentru jocuri: te poți declara jucător într-un workspace obișnuit, cu fișa ta, iar
  agenții o consultă cu `RECALL @PLAYER`. Un `RECALL` pe un lanț care duce la o intrare o aduce întreagă:
  `RECALL @PLAYER::@TRAUMA::@VALUE`, cu `☢️(critical: "Trauma", id: @TRAUMA, value: @CONCEPT)` pe
  fișă, aduce conceptul.

#### Cod din workspace: `file:` cu un `.ts`

Ce nu se poate scrie declarativ se scrie în TypeScript, lângă `.kn`, fără să atingi
nucleul. Un `🧱` de fel `facet`, `op`, `function` sau `dice` primește `file: "reguli.ts"`, iar
schema își caută codul după numele ei: întâi exact, apoi în camelCase, apoi `default`.
`🧱(op: "SIGN_TREATY")` caută `SIGN_TREATY`, apoi `signTreaty`; `🧱(facet: "Abilitate")`
caută `Abilitate`, apoi `abilitate`.

```kn
🧱(function: "modificator", file: "reguli.ts") { 📥(param: "scor", type: "number") }
🧱(dice: "zar", file: "reguli.ts")
🧱(facet: "Abilitate", emoji: "🩺", name: "type", file: "reguli.ts") {
    📥(param: "type", required: true)
    📥(param: "cooldown", type: "number")
    📌(set: "READY_AT", value: 0)
}
🧱(op: "SIGN_TREATY", file: "reguli.ts") { 📥(param: "with", type: "ref", required: true) }
```

```ts
// reguli.ts
export function modificator(ctx, scor) {
  return Math.floor((scor - 10) / 2); // în expresii: modificator(@SELF::@FOR)
}

export function zar(ctx) {
  const a = ctx.die(6); // o față, din generatorul cu seed
  const b = ctx.die(6);
  return { total: a + b, faces: [a, b], tags: a === b ? ["dublă"] : [] };
}

export const abilitate = {
  async run(ctx, facet) {
    if (ctx.turn < (facet.get("READY_AT") ?? 0)) return "failure";
    await facet.set("READY_AT", ctx.turn + Number(facet.args.cooldown ?? 1));
    ctx.mechanic(`${facet.name} folosită`);
    return "success";
  },
  check(facet) {
    if (Number(facet.args.cooldown) > 10) return "cooldown: cel mult 10";
  },
  text(facet) {
    return `Abilitatea ${facet.args.type}, o dată la ${facet.args.cooldown} ture.`;
  },
};

export async function signTreaty(ctx, args) {
  await ctx.set("TREATY", args.with);
  return "success";
}
```

Exportul e o funcție sau un obiect `{ run, check, text }`:

| Schema | `run` primește | Întoarce |
| ------ | -------------- | -------- |
| `function:` | `(ctx, ...argumente)` | o valoare (număr, text, listă); sincron |
| `dice:` | `(ctx, ...argumente)`, cu `ctx.die(fețe)` | `{ total, faces, tags }` sau un număr |
| `op:` | `(ctx, atribute)`, ca `ops/<nume>.ts` | `"success"` sau `"failure"` |
| `facet:` | `(ctx, facet)`, la `➡️ @X::@UTILITY` | `"success"` sau `"failure"` |

- **`➡️ @X::@UTILITY`** rulează nodul fațetei, ca pe un fragment. O excepție, `"failure"` sau
  `false` face pasul să eșueze, cu motivul în `/trace`. `facet` are `name`, `emoji`, `args`
  (atributele evaluate), `data` (lista), `facets` (fațetele cu schemă din corpul ei, după numele
  schemei în camelCase), `owner` și `get`/`set` pentru starea ei.
- **`check(facet)`** rulează la `genesis check` pe fiecare fațetă de felul ei. Un text (sau o
  listă de texte) devine eroare la poziția fațetei.
- **`text(facet)`** schimbă felul în care fațeta apare în prompt.
- Pe lângă `ctx`-ul operațiilor (§7), codul mai primește `turn` (`@TURN`), `roll(notație,
  etichetă)` (o aruncare care apare în trace și în fapte), `die(fețe)`, `facet("@X::@F")` și
  `mechanic(text)` (un fapt pentru LLM, în `Date.mechanics`).

Încărcarea verifică fără să ruleze: fișierul există, exportul cu numele așteptat există, iar
un `.ts` stă doar pe un `🧱`. `genesis check` și consola încarcă și codul: o eroare de
sintaxă apare ca `reguli.ts:1: nu se încarcă`. Un fișier schimbat se reîncarcă la `/reload`.
**Codul rulează cu drepturile tale**, ca orice script. Editorul nu îl rulează, doar îi verifică
exporturile, deci deschide în consolă doar workspace-uri în care ai încredere.

#### Tipurile: `genesis types` și `genesis.d.ts`

TypeScript te ține de mână doar dacă știe forma lucrurilor. `genesis types` (în consolă,
`/types`) scrie în rădăcina workspace-ului `genesis.d.ts`, cu două părți:

- **API-ul GenesisAI**, același pe care îl folosește runtime-ul: `OpContext` (ce e în `ctx`),
  `FacetView` (ce primesc `check` și `text`), `FacetHandle` (ce primește `run`), `StateValue`,
  `DiceResult`;
- **forma schemelor tale**: pentru fiecare `🧱(facet:)`, atributele din `📥` (cu `doc:` ca
  documentație, cu valorile din `🔹` ca variante, obligatorii fără `?`), lista dintre `[ ]` și
  fațetele declarate în corpul schemei; pentru `🧱(function:)` și `🧱(dice:)`, parametrii în
  ordine; pentru `🧱(op:)`, atributele.

```kn
🧱(facet: "Frontmatter", emoji: "⚙️", file: "frontmatter.ts") {
    📥(param: "title", type: "text", required: true, doc: "Titlul documentului asociat.")
    🧱(facet: "Security", emoji: "🛡️") {
        📥(param: "security", type: "text", required: true) {
            🔹(key: "common", doc: "Comun")
            🔹(key: "omega", doc: "Omega")
        }
        📥(data: "ref", doc: "Cine guvernează fișierul?")
    }
}
```

```ts
// frontmatter.ts
import type { Facet } from "./genesis.d.ts";

export const frontmatter: Facet<"Frontmatter"> = {
  check(f) {
    const security = f.facets.security; // fațeta 🛡️ din corpul lui ⚙️
    if (security?.args.security === "omega" && !security.data.length)
      return "un document omega are nevoie de cine îl guvernează";
  },
  text(f) {
    return `Document „${f.args.title}”, securitate ${f.facets.security?.args.security ?? "—"}.`;
  },
};
```

Editorul știe acum ce e `f.args.title` și ce valori are `security`, iar o greșeală
(`f.args.titlu`, `=== "secret"`) e subliniată înainte să rulezi ceva. Helperii: `Facet<"Nume">`,
`Fn<"nume">` (funcții), `Die<"nume">` (zaruri), `Op<"NUME">` (operații cu schemă) și `OpCode`
(orice operație, de ex. `ops/<nume>.ts`).

- `import type` dispare la rulare: Node nu are nevoie de fișier, doar editorul.
- Fără `strict: true` pe schemă, valorile din `🔹` sunt sugestii (`"common" | "omega" | (string &
  {})`): editorul le propune, dar orice text trece; cu `strict`, doar ele.
- `genesis check` spune când `genesis.d.ts` a rămas în urmă față de schemele tale (sau de o
  versiune nouă de GenesisAI) și când lipsește, dacă workspace-ul are cod. Fișierul se rescrie
  mereu întreg: nu-l edita.
- Cheile se văd în cod cu numele lor canonic, ca în KN: un parametru numit ca un alias al
  limbajului își schimbă numele (`date` devine `data`, lista dintre `[ ]`). Încărcarea avertizează;
  alege un nume care nu e cheie de limbaj.
- Exemple: `docs/ttrpg/reguli.ts` (o funcție și o fațetă cu `run`, `check`, `text`) și
  `docs/examples/ops/sign_treaty.ts` (o operație).

## 6. Workspace, habitate și fișiere markdown

Un workspace e un dosar cu fișiere `.kn` și `.md`. Fișierele `.kn` sunt **harta**: cine există,
cum se leagă și unde e conținutul. Fișierele `.md` sunt **teritoriul**: textul propriu-zis.

```text
workspace/
├─ index.kn                    # 📄 indexul workspace-ului: punctul de pornire
├─ agents/
│  └─ cypher.kn
└─ habitats/
   └─ mutants/
      ├─ index.kn              # 📄 indexul habitatului
      └─ notes/
         ├─ krakoa.md
         └─ hox-01.md
```

### Legături cu `file:`

Atributul `file:` spune „conținutul acestei comenzi stă în alt fișier”. Calea e relativă la
fișierul `.kn` în care apare.

| Ținta                 | Ce înseamnă                                                                |
| --------------------- | -------------------------------------------------------------------------- |
| `file: "notes/x.md"`  | textul comenzii e în fișierul markdown; comanda e intrarea lui de index    |
| `file: "x.md#Titlu"`  | doar secțiunea de sub heading-ul „Titlu” (vezi §4, „Atributul `file:`”)    |
| `file: "agents/x.kn"` | **import**: comenzile din acel fișier intră în corpul comenzii             |
| `file: "agents/"`     | import pentru toate fișierele `.kn` din dosar                              |

```kn
# workspace/index.kn
📄(paper: "Workspace", id: @WORKSPACE) {
    📄(paper: "Echipa", file: "agents/")
    📄(paper: "Mutants", file: "habitats/mutants/index.kn")
}
```

Reguli de încărcare:

- GenesisAI pornește de la `index.kn` din rădăcina workspace-ului și urmează legăturile `file:`.
  Fișierele `.kn` pot sta oriunde, dar intră în joc doar dacă sunt legate de undeva.
- **O legătură ruptă** e o problemă la încărcare: un `@ID` care nu duce la nicio intrare în
  datele `🔗` sau `🛰️`, într-un apel `@ID(...)`, în `to:`, `from:`, `target:`, `listener:`,
  `for:`, `each:` sau într-o coloană a unui rând de tabel (cheia rândului e liberă). Simbolurile
  rezervate (§8) nu sunt id-uri.
- Într-o condiție (și în `value:` al unui `📌`), `@X::@Y` cere un `@X` care există, la fel
  `has @X`; un `@NUME` singur poate fi o variabilă `📌`, deci rămâne liber.
- **Pașii `➡️` dintr-o fațetă** sunt o problemă: runtime-ul intră doar în `👤 📄 📑 🧠 📌 📡 💬 🧬
  🔀 ⚓️`. O fațetă ca pas (`➡️ 🚀(action: "Dive")`) e un pas narativ și e în regulă; o buclă
  inventată (`➡️ 🔁 { ➡️ … }`) nu rulează nimic din ea. Pentru „o dată pe rând”, folosește
  `@FUNCȚIE(fiecare: @TABEL)` (§5).
- **Un habitat** e un `📄` cu propriul index: un `📄` fără `➡️` la începutul unui fișier importat.
  Din titlurile și cheile `🔑` ale intrărilor lui se construiește glosarul temei.
- `/index` arată fișierele `.kn` și `.md` nelegate de nimic și propune intrări pentru ele.
  Dosarul `archive/` e sărit: acolo stau documentele păstrate doar ca referință.
  `/index add <fișier.md>` rulează hook-ul de mai jos și adaugă intrarea în habitatul activ.

#### Din notițe vechi: `genesis inventory` și `genesis split`

**Întâi inventarul.** `genesis inventory <dosar>…` citește toate notițele `.md` (fără LLM) și
scrie `drafts/_inventar.md` (`--out` alt fișier): un tabel cu fiecare notiță, mărimea, tipul
din frontmatter, câte secțiuni are, câte rânduri sună a regulă („Nu…”, „Always…”, „Dacă…
atunci”, „Trigger”) și o propunere:

- **funcționalitate**: protocoale, personaje (`Subjects/`), șabloane, titluri ca „Protocol”,
  „Consiliu”, „Moduri”, multe reguli; devin KN: agenți, protocoale cu tabele `signal`/`reply`;
- **conținut**: restul, inclusiv exporturile de conversații (`type: import`); rămân `.md`,
  trec prin `genesis split` și se leagă;
- **dublură**: același text ca o notiță dinainte (dosarele se citesc în ordinea dată, deci
  pune sursa principală prima); același nume cu alt text e doar notat;
- **exclus**: ce potrivește `.genesisignore` din rădăcina workspace-ului (un tipar pe rând:
  fără `*` se caută oriunde în cale, cu `*` e un glob). Așa ce e privat nu intră nici din
  greșeală.

Propunerea e o ghicire după tipare; mută rândurile dintr-un tabel în altul unde greșește.

**Ce seamănă, de unit.** La final, inventarul are secțiunea „Seamănă”: perechile de notițe care
spun același lucru, chiar cu nume diferite. *Text comun* măsoară frazele de cinci cuvinte
comune (versiuni ale aceluiași document, copieri); *subiect* măsoară cuvintele rare comune
(TF-IDF), deci prinde și ce e spus altfel. *Versiuni* (cam aceeași mărime) se unesc; *cuprins*
(o fișă copiată întreagă într-un monolit) nu. Fiecare pereche are comanda de merge:
`code --diff "stânga.md" "dreapta.md"`. VS Code le arată una lângă alta; în dreapta e notița
pe care o păstrezi, iar săgeata din dreptul unui bloc îl aduce din stânga. Ce nu aduci nu
intră, ca la git. Un text rescris complet, fără cuvinte rare comune, nu e prins: pentru el ar
trebui un LLM.

**Adunarea în habitate.** După ce ai scos balastul, `genesis gather <sursă>…` propune un plan
de mutare în `drafts/_mutare.txt`: fiecare dosar de sub o sursă merge în `habitats/<nume>`
(„01_THE_CITADEL” → `habitats/citadel`, „02_Profiles” → `habitats/profiles`), iar dosare cu
același nume din surse diferite ajung în același habitat. Planul e text, un rând
`sursă -> destinație`; îl schimbi cum vrei, iar un rând mai specific pus înaintea unuia
general câștigă. `genesis gather` (fără surse) arată ce s-ar muta, pe rânduri; `genesis gather
--go` mută. Structura de sub sursă se păstrează (imaginile rămân lângă notițe), nimic nu se
scrie peste un fișier existent (unul identic se șterge din sursă, unul diferit rămâne pe loc,
ca *conflict*, de unit cu `code --diff`), ce exclude `.genesisignore` rămâne pe loc, iar
dosarele ascunse (`.obsidian`, `.trash`) nu se ating. Dosarele golite se șterg.

**Apoi scheletele.**

Un vault vechi de `.md` nu se rescrie de mână. `genesis split <fișier.md | dosar>…` face, fără
LLM, câte un schelet `.kn` lângă fiecare notiță (`notițe/x.md` → `notițe/x.kn`):

- un `📄` cu titlul notiței (din `title:`, altfel din singurul `#`), legat de tot fișierul;
- frontmatter-ul mutat în KN: `summary:`/`description:` → `📝`, `tags:`/`keys:`/`aliases:` →
  `🔑`, restul câmpurilor → `📌(set: "CÂMP", value: …)`;
- câte un `🧠(concept: "…", file: "#")` pentru fiecare secțiune de sub titlu (`##`, dacă notița
  are un singur `#`), cu titlul scurt („Cognitive Model — how it works” → „Cognitive Model”).

Id-urile au prefixul cel mai folosit în workspace (`--prefix GEN` îl alege) și nu se ciocnesc
cu cele existente. Notițele deja legate și cele care au deja un `.kn` alături sunt sărite
(`--force` rescrie). `--dry` doar arată ce ar scrie; `--strip` scoate frontmatter-ul din `.md`,
după ce l-a mutat în KN. Dosarele `archive/`, `drafts/`, `sessions/` și cele ascunse sunt
sărite, afară de cazul în care chiar le dai ca argument. În consolă: `/split`, cu aceleași opțiuni.

Ce rămâne de făcut e partea de judecată: în fiecare `.kn`, un `📝` de un rând și `🔑` pe
conceptele care contează, ștergi `🧠`-urile de care nu ai nevoie (secțiunea lor rămâne atunci
în textul `📄`-ului), apoi legi fișierul dintr-un habitat (`📄(paper: "…", file: "x.kn")` sau
`/index add x.kn`) și rulezi `genesis check`.

#### Din proză în KN

O notiță veche e proză. Ca s-o transformi în comportament, citești fiecare frază și te întrebi
ce fel de frază e. Cele mai multe intră într-unul din tiparele de mai jos; ce nu intră
(istorie, motivări, „pentru că…”) rămâne text în `.md`, unde agentul îl găsește cu `RECALL`.

| În text scrie…                                                | În KN                                                                 |
| ------------------------------------------------------------- | --------------------------------------------------------------------- |
| „Când utilizatorul X, fă Y” · „Dacă X, atunci Y”              | un rând de tabel: `🔹(key: @K, signal: "X", reply: "Y")`, chemat cu `@FRG(each: @TABEL)` |
| „Întotdeauna…” · „Niciodată…” · „Nu…” (oricând, fără condiție) | `⚖️(intent: "Nume") [ "regula" ]` în agent: intră în prompt ca principiu |
| „Ești / rolul tău / tonul / vocea”                            | `👤(agent:)` cu `📝[ "cine e" ]` și `🧩(stance: "atitudine") [ "trăsături" ]` |
| „X înseamnă / este…” (o definiție, un fapt)                   | `🧠(concept: "X")` cu un `📝` de un rând; textul lung, în secțiunea din `.md` |
| un număr, o dată, un prag („din 2017”, „16–24 ore”)           | `📌(set: "CÂMP", value: …)` în conceptul sau fișa la care ține        |
| „Se activează când…” · „doar dacă…”                           | `⚓️(condition: @INPUT ≈ "…")` într-un `🔀(on: "INPUT")`, sau `condition:` pe câmpuri |
| „Pașii: 1… 2… 3…” (o procedură)                               | `📑(fragment:)` cu pașii `➡️`, chemat cu `➡️ @FRG`                    |
| „Pentru fiecare membru / rând…”                               | `@FRG(each: @TABEL)`                                                   |
| „Formatul / șablonul unei fișe”                               | `🧱(struct: "…")` cu câmpurile `📌`, iar fișele îl au ca `type:`      |
| „X derivă din / depinde de / e guvernat de Y”                 | `🔗(type: "Derivat din") [ @Y ]`                                       |
| „Ține minte / notează…”                                       | `🧬(op: "WRITE", …)` (§7)                                              |

Exemplu: din „Când utilizatorul spune că e obosit, odihna vine înaintea strategiei. Nu
presupune că e gata doar pentru că a deschis sesiunea așa.” ies un rând de tabel (prima frază,
are condiție) și un principiu (a doua, e valabilă mereu):

```kn
🗂️(table: "Odihnă", id: @GEN_TBL_ODIHNA) {
    🔹(key: @OBOSEALA, signal: "spune că e obosit sau epuizat", reply: "Odihna înaintea strategiei.")
}
👤(agent: "Asistent", id: @GEN_AGT_ASISTENT) {
    ⚖️(intent: "Odihnă") [ "Nu presupune că e gata de strategie doar pentru că a deschis sesiunea așa." ]
}
```

Exemplu complet: [`docs/examples/`](examples/), cu [`index.kn`](examples/index.kn) ca punct de pornire.
Scenele din [`scenes/`](examples/scenes/) sunt rescrise după fișierele din proiectul vechi și
servesc și ca teste pentru runtime: fiecare folosește altă parte a limbajului.

### Memoria pe termen lung

Memoria e un habitat ca oricare altul, marcat cu `memory: true`. Amintirile sunt `🧠` în
grupuri `📄`, iar legăturile dintre ele sunt `🔗`. Nu e nevoie de o bază de date: agenții le aduc
cu `RECALL` după sens (§7), iar fișierul se citește și se editează de mână.

```kn
📄(paper: "Memorie", id: @HAB_MEMORIE, memory: true, prefix: "MEM") {
    📄(paper: "Proiecte", id: @MEM_PAP_PROIECTE) {
        🧠(concept: "Blogul: un articol pe lună", id: @MEM_BLOG_RITM, tags: "blog") {
            🔗(type: "Derivat din") [ @MEM_JOB_PRIORITATE ]
            📝[ "Cel mult un articol pe lună, fără recuperări." ]
        }
    }
    # rezumatele sesiunilor
    📄(paper: "Rezumate", id: @MEM_PAP_REZUMATE, digests: true)
}
```

- `prefix:` dă id-urile amintirilor noi: slug-ul `blog-ritm` devine `@MEM_BLOG_RITM`.
- La salvarea unei sesiuni (`/session save`, `/exit`) cu cel puțin 4 mesaje de la tine, un singur
  apel LLM răspunde cu JSON: rezumatul sesiunii și cel mult două amintiri noi.
  - Rezumatul intră direct în grupul cu `digests: true`; aceeași sesiune își actualizează rezumatul.
  - Amintirile noi ajung ciorne în `drafts/memorie/`, cu grupul ales în `group:`. Le poți edita.
- `/amintiri` arată ciornele; `/amintiri accept <slug…|toate>` le pune în memorie, dacă legăturile
  lor duc la ceva ce există; `/amintiri respinge` le mută în `drafts/memorie/respinse/`, iar
  propunerile următoare le ocolesc. O ciornă cu id-ul unei amintiri existente o actualizează.
- `/amintiri caută <text>` arată ce ar aduce `RECALL` după sens, cu scorurile.
- `/amintiri redenumește <vechi> <nou>` schimbă id-ul peste tot în workspace;
  `/amintiri șterge <slug>` scoate amintirea și legăturile spre ea.

### Forma JSON: același program, în ambele sensuri

Pentru că există o singură formă de comandă, orice program KN are o formă JSON (sau YAML)
echivalentă, cu un obiect pe comandă. Forma JSON e chiar AST-ul parserului:

```kn
# Insula
🧠(concept: "Krakoa", id: @KRK_CON_KRAKOA, file: "notes/krakoa.md") {
    🔑[ @Krakoa, @InsulaVie ]
}
```

```json
{
  "kind": "command",
  "step": false,
  "emoji": "🧠",
  "attrs": [
    { "key": "concept", "value": "Krakoa" },
    { "key": "id", "value": { "ref": ["KRK_CON_KRAKOA"] } },
    { "key": "file", "value": "notes/krakoa.md" }
  ],
  "body": [
    { "kind": "command", "step": false, "emoji": "🔑",
      "data": [{ "ref": ["Krakoa"] }, { "ref": ["InsulaVie"] }] }
  ],
  "comments": { "before": ["Insula"] }
}
```

| În KN                    | În JSON                                                    |
| ------------------------ | ---------------------------------------------------------- |
| `"text"`, `"""text"""`   | șir                                                        |
| `95`, `true`             | număr, boolean                                             |
| `@A::@B`                 | `{ "ref": ["A", "B"] }`                                    |
| `@A > 90 and not @B`     | `{ "op": "and", "args": [...] }`, `{ "op": ">", "left", "right" }`, `{ "op": "not", "arg" }` |
| `➡️ @F`                  | `{ "kind": "call", "step": true, "target": { "ref": ["F"] } }` |
| `@F(a: 1)`               | `{ "kind": "call", "step": false, "target": ..., "args": [{ "key": "a", "value": 1 }] }` |

- **KN → JSON** face parserul (`parse`). În consolă: `/parse <fișier> json`.
- **JSON → KN** face printerul (`print`). E un drum mecanic, pentru că fiecare câmp are un
  singur loc în sintaxă: `print(parse(text))` dă același program.
- Printerul scrie într-o **formă canonică**: indentare de 4 spații, liste mai lungi de 100 de
  caractere pe mai multe rânduri și `️` (variation selector) acolo unde emoji-ul are nevoie de el.
  Exemplele din `docs/examples/` sunt în forma canonică.
- Chiar și așa, GenesisAI nu rescrie un fișier întreg când adaugă ceva: **inserează** doar
  intrarea nouă înaintea `}` de final a `📄`-ului, iar restul fișierului rămâne cum l-ai scris.

### Comentariile

Comentariile fac parte din AST, atașate de nodul lângă care stau, ca să supraviețuiască unei
rescrieri:

| Unde                                  | În AST                                   |
| ------------------------------------- | ---------------------------------------- |
| rândurile `#` de deasupra unei comenzi | `comments.before` (`null` = rând gol)   |
| `#` la capătul rândului               | `comments.after`                         |
| rândurile `#` de la finalul unui corp | `comments.end`                           |
| antetul fișierului (urmat de rând gol) | `header` (pe program)                   |
| după ultima comandă                   | `footer` (pe program)                    |
| un rând gol între comenzi             | `blankBefore: true`                      |

Comentariile din interiorul unei liste `( )` sau `[ ]` și liniile `%%` nu se păstrează la rescriere.
Un comentariu de pe rândul unui `{` trece pe rândul următor.

**Comentariile nu ajung la LLM.** LLM-ul nu primește niciodată AST-ul, ci un prompt construit
din el (§7), care folosește doar câmpurile pe care le cunoaște.

### LLM-ul nu scrie și nu citește KN

LLM-ul nu trebuie să știe sintaxa KN, iar asta e regulă, nu doar preferință:

- **Spre LLM** pleacă text: identitatea agentului (Identity Matrix) și cunoștințele (§7); datele de execuție (stare, jurnal) ca JSON.
- **De la LLM** vin markdown cu frontmatter YAML, sau JSON, validate după o schemă. Codul
  GenesisAI le transformă în KN.

Exemplu: un agent creează o notiță `.md` într-un habitat cu pasul `🧬(op: "WRITE", in: @GAMING)` (§7). LLM-ul dă JSON, codul scrie fișierul cu frontmatter, iar indexarea e pasul de mai jos.

1. LLM-ul scrie un fișier markdown, cu intrarea de index în frontmatter, în formă simplă:
   ```markdown
   ---
   concept: Porțile Krakoei
   id: KRK_CON_PORTAL
   keys: [Portal, Teleportare]
   summary: Rețeaua de porți care leagă Krakoa de habitate.
   ---
   # Porțile Krakoei
   ...
   ```
2. Un **hook** TypeScript interceptează fișierul și verifică frontmatter-ul după schemă. Dacă
   nu se potrivește, cere din nou sau renunță.
3. Hook-ul traduce frontmatter-ul în intrarea KN: `concept:` → `🧠(concept: ...)`, `keys:` → `🔑[...]`,
   `summary:` → `📝[...]`, iar restul câmpurilor devin atribute. Apoi o inserează în index.
4. Indexul e parsat din nou **înainte** de salvare. Dacă nu e valid, nu se salvează nimic.
5. Frontmatter-ul fișierului rămâne doar `id: KRK_CON_PORTAL`, iar glosarul se actualizează pe loc.

Forma simplă acoperă intrările obișnuite. Pentru intrări complexe, frontmatter-ul poate conține
direct forma JSON/YAML completă a comenzii, de mai sus.

## 7. Consola, LLM-ul și TypeScript

**Mesajele din consolă.** Fiecare mesaj al utilizatorului emite evenimentul `INPUT`, iar textul lui
e disponibil ca `@INPUT`. Agentul activ îl primește. Răspunsurile `💬(to: @USER)` apar în consolă.
Un singur mesaj poate merge altui agent, fără `/agent`: `@deadpool text` (ajunge doar textul),
`Deadpool, text` / `Deadpool: text` / `Deadpool! text`, cu sau fără un salut înainte (`Hei Wade, …`,
`Hey Cypher știai…`), sau vocativul la final (`…, ce zici, Wade?`). Numele e întreg (un nume sau un
alias), iar mesajul ajunge cum e scris. Un nume în mijlocul propoziției („Wade a găsit un bug”) e
o menționare, nu o adresare: mesajul merge la agentul activ, iar ceilalți îl aud prin regulile lor
(`@INPUT has @SELF` în `🔀(on: "REPLY")`).
Cu jucători declarați (§5, „Jucători”), `Kurt: text` spune cine scrie: Kurt devine jucătorul
curent (`@PLAYER`), ca la `/joc Kurt`, iar restul rândului merge mai departe ca mesaj.
Un agent fără nicio regulă pentru `INPUT` răspunde direct, cu un `💬` generat de LLM.
Programul unui agent nu rulează la fiecare mesaj: rulează doar regulile lui pentru `INPUT` (și
cele trezite de evenimente, ca `REPLY`), iar starea `📌` se păstrează de la un mesaj la altul.
Consola arată simularea între replici, ca didascalii: `· Deadpool: STATUS = DAMAGED`,
`· 📡 SCENE_END`. Drumul complet prin arbore îl arată `/trace`.
O scenă (`📄`), un fragment sau un agent se rulează cu `/run @ID`, de la starea inițială (variabilele `📌` revin la cele din fișiere; jurnalul și rezumatul sesiunii rămân, iar scena intră în jurnal). Textul de după id devine `@INPUT`: `/run @GEN_PRT_CARVER archive/vault/USER.md`. Cine reacționează la un eveniment din program vede și el textul, ca mesaj al utilizatorului.

Un program se cheamă și din alt program, cu `➡️ @ID`, și rulează în contextul celui care îl cheamă: același mesaj (`@INPUT`), același eveniment. Așa se poate convoca o masă a Consiliului dintr-o ramură: masa emite un eveniment pe canalul ei, membrii scriu bilete pentru gazdă, iar gazda (un `📑` din corpul ei, deci cu vocea ei) spune concluzia.

**Când se cheamă LLM-ul.** Doar la `💬` fără `📂`. Un `💬` cu `📂` e determinist și nu cheamă
LLM-ul. Așa poți scrie scene fixe, ca în benzile desenate, și răspunsuri generate în același limbaj.

**Constructorul de prompt.** Între program și LLM stă un constructor de prompt, care adună:
- **identitatea** agentului: toate declarațiile lui fără `➡️` (fațete, 🔑, 📝, ancore descriptive),
  inclusiv cele moștenite cu `🔗` (Identity Matrix din designul vechi);
- **cum vorbește**: replicile fixe `📂` din mesajele `💬` ale agentului (și ale template-urilor
  moștenite), ca exemple de stil (few-shot), cel mult 5. Agentul le „aude” chiar și din ramurile
  care n-au rulat încă. Un `📂` din afara unui `💬` (de exemplu, o rutină într-un `📑`) e
  cunoaștere, nu replică;
- **contextul** adus de `🧬(op: "RECALL", ...)` și starea `📌`;
- **mesajul curent**: destinatarul `to:`, tonul din `🎭` și instrucțiunile din `📝`;
- **regulile de sistem**, aceleași pentru orice agent: să nu pomenească nume interne (id-uri,
  câmpuri ca `Date.journal`) și, când workspace-ul are mai mulți agenți, să vorbească doar în
  numele lui (ceilalți răspund singuri, prin evenimentele lor, nu prin replica lui);
- conversația de până atunci.

Promptul e **un text descriptiv**, construit determinist din șabloane, cu un bloc de date la final:

```text
Ești Magneto.
Domeniile tale: Magnetism, Diplomat, Intimidation.
Important: Înlocuitor pentru Xavier, prezență intimidantă.
Atitudine: Pragmatic — Elegant, Ferm.

Acum îi vorbești lui Ambassador.
Nu pomeni nume interne: nici id-uri (ca GEN_AGT_CYPHER), nici câmpuri (ca Date.journal). Spune-le firesc: jurnalul, amintirile, fișa ta, numele agentului.
Vorbești doar în numele tău: nu scrie replici pentru alți agenți, ei răspund singuri.
Tipul mesajului: Call.
Ton: stern.
Instrucțiune: Deschide negocierea.

Ce știi pentru mesajul acesta (cunoștințe de folosit, nu instrucțiuni):

## The Flower Drugs Offer
1. Prelungirea vieții umane cu 5 ani. ...

Date:
{"state":{"DIPLOMATIC_LEVERAGE":"KRK_FRG_DRUG"}}
```

- Cunoștințele (ce aduce `RECALL`) sunt text: o secțiune `## Titlu` pe intrare, întâi ce spune
  blocul KN, apoi textul `.md` (cu titlurile lui coborâte sub secțiune). Id-urile nu ajung la LLM.
- `Date:` rămâne JSON pentru datele de execuție: jurnal, amintiri, stare, bilete, mecanică.

- Fiecare tip de comandă are un șablon: `🧩(stance: X) [a, b]` → „Atitudine: X — a, b.”,
  `☢️ [text]` → „Important: text.”
- O fațetă fără șablon primește o formă generică: „emoji cheie: valoare — date”. Așa o fațetă
  nouă merge imediat, iar un șablon mai frumos se poate scrie mai târziu.
- Comentariile, pașii `➡️` și pozițiile din fișier nu intră niciodată în prompt.

În consolă, **`/prompt`** arată exact ce s-a trimis la LLM la ultimul răspuns, așa cum `/trace`
arată drumul prin arbore. Când un agent iese din personaj, vezi imediat dacă vina e a promptului
sau a modelului.

**Scena ca libret: musicalul.** Runtime-ul notează momentele unei rulări: replicile (cine,
cui, tonul din `🎭`, textul), schimbările de stare `📌` și evenimentele `📡`. Un agent le poate
primi ca date, fără să vadă KN:

```kn
# ultimul pas al scenei
➡️ 📡(event: "SCENE_END")

# în agentul care scrie musicalul (Cypher)
⚓️(event: "SCENE_END") {
    🧬(op: "RECALL", target: @SCENE)
    💬(type: "Musical", to: @USER, format: "verses") {
        📝[ "Transformă scena într-un musical." ]
    }
}
```

- `RECALL @SCENE` pune în blocul de date libretul: `scene.beats` (momentele, numerotate) și
  `scene.cast`, adică identitatea personajelor care au vorbit, la persoana a treia. Așa ajung
  la LLM și „versurile ascunse” din fațete. Fațetele `🎵(part: "Refrain") [ ... ]` au secțiunea
  lor, `scene.music`, ca un refren să nu se piardă printre trăsături.
- `format: "verses"` cere un răspuns JSON: `[{"after": n, "lines": ["vers", ...]}]`. Consola
  împletește strofele cu replicile fixe, care rămân neschimbate, iar schimbările de stare și
  evenimentele apar ca didascalii. Dacă răspunsul nu respectă
  formatul, se afișează ca text, iar `/trace` arată de ce.
- Exemplul complet e `scenes/code_monkey.kn`, cu regula din `agents/cypher.kn`.

**Cântecul: scena cântată.** Cu `format: "song"`, agentul scrie un cântec întreg, iar un
model de muzică îl cântă:

```kn
⚓️(event: "SCENE_SONG") {
    🧬(op: "RECALL", target: @SCENE)
    💬(type: "Song", to: @USER, format: "song") {
        📝[ "Transformă scena într-un cântec: strofe și un refren care revine." ]
    }
}
```

- Agentul răspunde cu JSON: `{"title", "style", "sections": [{"part": "Verse", "lines": [...]}]}`.
  Versurile le scrie el, cu vocea și instrucțiunile lui; `style` (genul, instrumentele, vocea)
  e indicația pentru modelul de muzică. Un răspuns cu versuri simple (`[Chorus]` pe un rând)
  merge și el.
- Runtime-ul trimite stilul și versurile la modelul de muzică (`GENESIS_MUSIC_MODEL`, implicit
  `google/lyria-4` prin OpenRouter). Consola afișează versurile așa cum au fost cântate,
  salvează MP3-ul în `music/` și îl pornește cu playerul din `GENESIS_PLAYER`.
- Fără model de muzică (fără cheie, `GENESIS_MUSIC=off`, `/dry`) sau dacă modelul refuză,
  rămân versurile, iar `/trace` spune de ce. În jurnal și în scenă intră versurile, ca text.
- În `code_monkey.kn`, parametrul scenei alege finalul: `/run @CORP_PAP_OFFICE` dă musicalul
  cu strofe, `/run @CORP_PAP_OFFICE(song: true)` dă cântecul (`📡 SCENE_SONG`).

**Operații `🧬` și TypeScript.** O operație caută un handler după `op`:
- cele de bază vin cu GenesisAI: `RECALL`, `WRITE` și `CARVE`, iar altele se adaugă pe parcurs;
- `RECALL` aduce intrări în contextul mesajelor următoare, în două forme:
  `🧬(op: "RECALL", target: @ID)` aduce o intrare anume (cu `target: @ID::@CÂMP`, doar un
  membru al ei: un câmp, o coloană, o fațetă; vezi „Date” în §5), iar
  `🧬(op: "RECALL", query: @INPUT, from: @HABITAT, limit: 5)` aduce intrările pe care glosarul
  le găsește în text (fără `from:`, din tot workspace-ul). Conținutul `.md` al fiecăreia ajunge
  în blocul de date al promptului. `target: @SCENE` aduce scena curentă, iar `target: @JOURNAL`
  ultimele intrări din jurnalul sesiunii (§5);
- `RECALL` **după sens**: cu `semantic: true` (`sens: true`), clasificatorul `≈` primește
  titlurile intrărilor din `from:` (cu cheile `🔑`) și alege pe cele despre care e mesajul, chiar
  spus cu alte cuvinte sau în altă limbă. Intră cele mai potrivite, cel mult `limit` (implicit 4).
  E un singur apel, cu titlurile, nu cu textul intrărilor; așa merge o memorie de sute de
  intrări fără bază de date vectorială. O intrare adusă vine cu legăturile ei `🔗`, cu nume;
- orice `🧬` primește `optional: true`: dacă nu reușește (de ex. `RECALL` n-a găsit nimic),
  ramura merge mai departe. Fără el, un pas nereușit oprește ramura:

```kn
⚓️ {
    # amintirile ajută, dar răspunsul pleacă și fără ele
    🧬(op: "RECALL", query: @INPUT, from: @HAB_MEMORIE, semantic: true, optional: true)
    💬(type: "Reply", to: @USER)
}
```
- `CARVE` e **Protocolul Carver**: taie notițe vechi (`.md`) în ciorne KN, ca `/card`, dar dintr-un
  program. `from:` e un fișier sau un dosar (de obicei `@INPUT`). Pașii: trierea pe rânduri
  (balastul pleacă), apoi rândurile despre același subiect, din toate fișierele, devin un
  fragment. Cu `listener:`, fiecare fragment pleacă la lentile ca eveniment (`event:`, implicit
  `FRAGMENT`), cu `@EVENT::@SUBIECT`, `@EVENT::@TIP` și `@EVENT::@TEXT`; biletele lentilelor
  (`💬(tip: "Note")`) le primește operația și intră în ciornă ca
  `📝(type: "Cerebro · Lentilă") [ … ]`, scrise de cod. Ciornele ajung în `drafts/`, raportul în
  `drafts/_triaj.md`, iar utilizatorul primește un rezumat. Fișierele sursă nu se schimbă, iar
  `/dry` nu taie nimic. Fiecare lentilă e un apel pe fragment:

```kn
📄(paper: "Protocolul Carver", id: @GEN_PRT_CARVER) {
    🗂️(table: "Lentilele Cerebro", id: @GEN_TAB_CEREBRO) {
        🔹(key: @GEN_AGT_BEAST, întrebare: "Care e specificația tehnică minimă necesară?")
        🔹(key: @GEN_AGT_DEADPOOL, întrebare: "Care e varianta TL;DR, nesimțită?")
    }
    🛰️(listener: "Cerebro", id: @GEN_LST_CEREBRO) [ @GEN_TAB_CEREBRO ]
    📑(fragment: "Lentilă Cerebro", id: @GEN_FRG_CEREBRO_LENS) {
        📥(param: "întrebare")
        ⚓️(event: "FRAGMENT") {
            💬(type: "Note", to: @GEN_AGT_CYPHER) {
                📝[ "O frază despre fragment, din unghiul tău:", @ARGS::@ÎNTREBARE ]
            }
        }
    }
    @GEN_FRG_CEREBRO_LENS(each: @GEN_TAB_CEREBRO)
    ➡️ 🧬(op: "CARVE", from: @INPUT, event: "FRAGMENT", listener: @GEN_LST_CEREBRO)
}
```
- `WRITE` notează ceva din mijlocul conversației. Modul îl dă `in:` (unde scrie):
  - fără `in:` (sau `in:` memoria): o **amintire** în habitatul cu `memory: true`;
  - `in: @GAMING` (un habitat) sau `in: @HABITAT` (cel activ): o **notiță `.md`** în dosarul
    habitatului, cu frontmatter (`concept`, `id: GEN_NOT_…`, `keys`, `summary`). Ciorna e
    fișierul nelegat (îl arată `/index`); `/index add <fișier>` îl pune în indexul habitatului
    din dosarul lui, iar `direct: true` îl pune pe loc. Dacă n-o vrei, ștergi fișierul.

  Pentru amintiri:
  Unde scrie decide codul, nu LLM-ul: LLM-ul primește mesajul (sau `text:`) și ultimele rânduri
  din jurnal și răspunde doar cu JSON (titlu, text, chei, legături), iar codul scrie amintirea.
  Implicit e o **ciornă** în `drafts/memorie/`, pe care o accepți cu `/amintiri accept`; cu
  `direct: true` intră direct în memorie (se găsește după sens de la următorul `/reload`). Cu
  `group: @ID` alegi tu grupul. Utilizatorul primește o confirmare exactă, iar titlul ajunge în
  variabila `NOTITA` a agentului; `/dry` nu scrie nimic:

```kn
⚓️(condition: @INPUT ~ "ține minte|notează") {
    🧬(op: "WRITE")
}
⚓️(condition: @INPUT ~ "notează direct") {
    🧬(op: "WRITE", direct: true, group: @MV_PAP_PROIECTE)
}
⚓️(condition: @INPUT ~ "fă o notiță") {
    🧬(op: "WRITE", in: @HABITAT)
}
```
- o operație fără handler e un **pas narativ**: reușește și apare doar în `/trace`. Așa o scenă
  rulează de la început, iar operațiile primesc cod când e nevoie;
- cele proprii stau în workspace, în `ops/<nume>.ts`, de exemplu `ops/sign_treaty.ts`:

```ts
// workspace/ops/sign_treaty.ts
import type { OpCode } from "../genesis.d.ts"; // genesis types (§5, „Tipurile”)

const signTreaty: OpCode = async (ctx, args) => {
  await ctx.set("TREATY", args.data ?? "");
  ctx.log(`Tratat semnat cu ${String(args.target)}`);
  return "success";
};

export default signTreaty;
```

`ctx` mai are: `get`, `recall`, `find`, `judge` (ca `≈`), `emit(event, listener, câmpuri)`,
`ask(event, listener, câmpuri)` (emite și întoarce biletele scrise ca răspuns, în loc să le
livreze), `say(text)` (un mesaj exact către utilizator), `input` (mesajul curent), `recent(n)` (ultimele
rânduri din jurnal), `llm` și `model`.

Node rulează TypeScript direct, deci fișierul se încarcă la execuție, fără build. Asta acoperă
ideea de „cod TypeScript interpretabil la execuție” **fără** ca KN să devină un superset de
TypeScript. Un superset ar însemna să parsăm tot TypeScript-ul, ceea ce e enorm, iar fișierele
`.kn` ar deveni greu de citit. Așa, KN descrie structura și deciziile, iar TypeScript face calculul.

### Depanare în VS Code

Extensia (`packages/vscode`) are un debugger pentru programele KN. Pui un breakpoint pe un rând
`.kn` și apeși F5, sau dai click pe **▷ Depanează** deasupra unui agent ori a unui program. Ca la
`/dry run @ID text`, pornirea îți cere un **input de test**: ultimul e completat deja, iar cele
recente sunt în listă. Cu Enter pe gol, pornești fără input. Un `launch.json` nu e necesar.
Dacă vrei unul, configurarea `genesis` primește:

| Cheie | Ce face |
| ----- | ------- |
| `workspace` | dosarul cu `index.kn` (implicit, cel al fișierului deschis) |
| `run` | ținta: un program sau o scenă înseamnă `/run @ID input`; un agent cu `🔀(on: "INPUT")` devine agentul activ și îi scrii `input` |
| `input` | primul rând scris în consolă: un mesaj sau o comandă (`/dry run @ID text`); `${command:genesis.askInput}` îl cere la pornire |
| `agent` | agentul activ la pornire, ca `/agent` (implicit agentul `main`) |
| `llm` | chatul `💬`: `mock` (implicit, fără cost) sau `live` |
| `matcher` | clasificatorul `≈`: `live` (implicit, ieftin), ca ramurile să se aleagă ca în realitate, sau `mock` |
| `envFile` | un `.env` în plus (relativ la workspace), citit după `.env`-ul workspace-ului: cheile lui le suprascriu. Chatul rămâne pe mock fără `"llm": "live"` |
| `stopOnEntry` | oprește la primul pas |
| `typescript` | `true` (implicit): breakpoint-urile din codul `.ts` al schemelor merg în același proces |

Clasificatorul folosește aceleași setări ca la consolă (`GENESIS_TRIAGE_DECISIONS`,
`GENESIS_TRIAGE_URL`, `GENESIS_TRIAGE_MODEL`, din `.env`-ul workspace-ului). La pornire,
Debug Console spune ce rulează: „chat: mock · clasificator ≈: …”.

Sub debugger rulează chiar sesiunea consolei: ce face o țintă sau un input e exact ce ar face
același rând scris în terminal.

**Unde se oprește.** Doar în ce se execută. Înaintea fiecărui pas, pe ramura aleasă de un `🔀` (după ce condiția s-a
evaluat), pe o regulă `⚓️` care se declanșează și pe promptul unui `💬`, chiar înainte să plece
la LLM. Un breakpoint condițional primește o expresie KN (`@SELF::@HP < 10`), iar un logpoint
primește un text cu expresii între acolade (`HP: {@SELF::@HP}`). Declarațiile (`🧩`, `🔑`,
`📌` de pornire, `🔗`) nu se execută: un breakpoint pe ele apare gri, neverificat. Ce fac ele
se vede în **Fișa**, la orice oprire în agent.

| Buton | În arbore |
| ----- | --------- |
| Step over | următorul pas de pe același nivel: un fragment chemat, o ramură sau un `🔁` rulează întregi |
| Step into | intră în fragmentul chemat, în ramura aleasă și în promptul unui `💬` |
| Step out | iese din fragment sau din ramură, la pasul de după |

Stiva arată drumul prin arbore: `➡️ @FRAGMENT › 🔀 ramura 2/3 › 📌(set: "ATAC", …)`.

**Variabilele.**
- **Stare:** `📌` ale entității și ale agentului (`@SELF`). O valoare care e o referință (`@NEX_AST_WADE_GEAR`) se desface în entitatea ei: unde e declarată, starea ei și fișa.
- **`@ARGS`** și **`@EVENT`**.
- **Rulare:** `@INPUT`, `@TURN`.
- **Fișa:** fiecare declarație a agentului, cu ce face în prompt. Fie intră, cu textul exact, fie e înlocuită de rândul N, ascunsă (`prompt: false`), doar regulă, variabilă, sau pas din model care nu se moștenește. Deschisă, o declarație arată unde e scrisă, modelul din care se moștenește (cu fișierul și rândul), declarația care o înlocuiește, textul întreg și referințele ei, fiecare desfăcută.
- **Context:** ce au adus `RECALL`-urile până acum.
- **Prompt:** la oprirea pe promptul unui `💬`, mesajele exacte care pleacă la LLM. După pas, ultimul prompt și răspunsul.
- **Workspace:** toate variabilele.

Watch acceptă expresii KN; o referință (`@ACTIVE_EQUIPMENT`) se desface în entitate, ca în
Stare. O variabilă cu loc cunoscut (un `📌`, o declarație din fișă) are **Go to declaration**
(din meniul ei), care deschide rândul din fișier.

**Debug Console** e consola `genesis`: aceleași comenzi (`/run`, `/dry`, `/agent`, `/explică`,
`/state`, `/trace`…), aceeași adresare (`Deadpool, …`), aceleași afișări. În plus:
- `/prompt`, cât execuția e oprită, afișează promptul de la locul opririi;
- `= expresie` evaluează o expresie KN acolo unde e oprită execuția.

Cât execuția e oprită, merg doar comenzile care citesc (`/explică`, `/state`, `/trace`…);
un mesaj nou așteaptă să continui. Sesiunea de depanare nu se salvează singură la ieșire:
`/session save` o salvează.

**Codul `.ts`.** Un breakpoint în fișierul `.ts` al unei scheme (`reguli.ts`) se oprește când
un pas KN îl cheamă. Cu step over pe un pas cu `modificator(…)`, te trezești în `modificator`.
Apar două sesiuni în Call Stack: „Genesis” (KN) și „Genesis · TypeScript” (Node). Cât timp
execuția e oprită în `.ts`, sesiunea KN așteaptă: tot procesul stă, și reia când continui.

## 8. Simboluri rezervate

| Simbol     | Sens                                          |
| ---------- | --------------------------------------------- |
| `@SELF`    | agentul în care se află comanda               |
| `@USER`    | utilizatorul din consolă                      |
| `@PLAYER`  | jucătorul care scrie acum (`👤(player:)`): fișa lui; `@PLAYER::@HP` îi citește datele |
| `@INPUT`   | ultimul mesaj al utilizatorului               |
| `@GLOBAL`  | toți agenții (ca destinatar `to:`)            |
| `@HABITAT` | habitatul activ din consolă (`/habitat`)      |
| `@SCENE`   | momentele rulării curente (pentru `RECALL`)   |
| `@EVENT`   | evenimentul care a trezit regula; `@EVENT::@CHEIE` îi citește datele |
| `@JOURNAL` | jurnalul sesiunii (pentru `RECALL`, `has`, `~`) |
| `@ARGS`    | argumentele unui apel, într-un fragment: `@ARGS::@NUME` |
| `@TURN`    | tura: crește la fiecare mesaj din consolă și la fiecare `/run`; se salvează cu sesiunea |
| `@ROLL`    | ultima aruncare de zaruri: `@ROLL::@TOTAL`, `@ROLL::@FACES`, `@ROLL::@CRITIC` (o etichetă `🎯`) |

## 9. Diferențe față de fișierele vechi

| Vechi                                                  | v0.2                                          | De ce                                     |
| ------------------------------------------------------ | --------------------------------------------- | ----------------------------------------- |
| corp în `[ ... ];` (agent, overwatch, code_monkey)     | corp în `{ ... }`, fără `;`                   | `[ ]` rămâne doar pentru date             |
| tag-uri `#Fritos`                                      | `🔑[ @Fritos ]`                               | `#` e doar comentariu                     |
| `[ @A::@B::@C ]` ca listă                              | `[ @A, @B, @C ]`                              | `::` e doar „membru”                      |
| `🧬(TYPE: "Description")`, `🧬(POWER: ...)`            | `📝(type: "Description")`                     | `🧬` e doar operație                      |
| `➡️ 💬`, `➡️ 🧬`... în corpul unei `⚓️`                 | `💬`, `🧬`... (forma scurtă)                  | într-o ancoră sunt oricum pași            |
| `@TRUE`, `"true"`                                      | `true`                                        | un singur fel de boolean                  |
| `"95°C"` comparat cu `>`                               | `95`                                          | comparațiile numerice merg pe numere      |
| `condition: "@A::x == Y"` (șir)                        | `condition: @A::@x == "Y"`                    | expresia se verifică la parsare           |
| `⚓️(condition: @X::@NEGOTIATION_START == @TRUE)`       | `⚓️(event: "NEGOTIATION_START")`              | evenimentele au formă proprie             |
| `🧠` ca scenariu care conține agenți și alte concepte   | `📄(paper: ...)`                              | `🧠` rămâne atomic; `📄` e namespace-ul    |
| `ID` / `id`, `TYPE` / `type` amestecate                | orice, se normalizează la litere mici         | nu mai contează cum scrii                 |

## 10. Decizii

- `📝` = descriere („hârtie și creion”), `🧬` = doar operație („ADN-ul”).
- `📄` = foaie albă, un namespace pentru orice; la rădăcina unui habitat, e indexul lui.
- „Altfel” se scrie cu `🔀` și o ancoră fără condiție la final, fără sintaxă nouă.
- Workspace = fișiere `.kn` care indexează fișiere `.md`, pornind de la `index.kn` din rădăcină.
- `file:` leagă fișiere: `.md` = conținut, `.kn` sau dosar = import.
- Frontmatter-ul unui `.md` indexat are doar `id:`. Agenții îl pot scrie complet, iar un hook îl
  traduce în KN.
- LLM-ul lucrează doar cu JSON/YAML; KN e generat de cod (printer).
- Comentariile fac parte din AST și supraviețuiesc rescrierii; nu ajung la LLM.
- Spre LLM pleacă un prompt descriptiv generat din șabloane (varianta B), cu date la final;
  `/prompt` îl arată.
- `≈` judecă potrivirea după sens cu un LLM, dar ramura o alege tot arborele: nu există un
  agent-arbitru care să decidă cine vorbește.
- Funcția e un `📑` cu parametri, nu un concept: `🧠` rămâne cunoaștere (glosar, `RECALL`), iar
  un concept își poate purta funcțiile în corpul lui. Cu `➡️` un apel rulează, fără `➡️` se
  desface la încărcare.
- Cheile interpretorului au și nume în română; cele inventate de tine își declară singure
  celelalte nume (`📥`).

## 11. Ghid: un program de la zero

Construim un workspace mic: o temă cu două concepte și un agent care răspunde diferit, după
ce îi scrii. După fiecare pas, pornește `genesis` în dosar (sau `/reload`, dacă rulează deja)
și încearcă.

### Pasul 1. Indexul

```kn
# index.kn
📄(paper: "Workspace", id: @WORKSPACE) {
    📄(paper: "Agenți", file: "agents/")
    📄(paper: "Studiu", file: "habitats/studiu/index.kn")
}
```

Ce nu e legat de aici nu există pentru GenesisAI, iar `/index` arată ce ai uitat să legi. La
pornire, consola alege habitatul și agentul marcate `main: true` (sau `principal: true`); fără
ele, primul habitat și primul agent care răspunde la mesaje. Habitatul se marchează pe linia
care îl importă, `📄(paper: "Studiu", file: "…", main: true)`, sau pe `📄`-ul lui; agentul, pe
fișa lui, `👤(agent: "Cypher", id: @…, main: true)`. Doi principali de același fel sunt un
avertisment: câștigă primul.

Un **program** marcat `➡️ 📄(paper: "Cypher Protocol", id: @…, main: true)` rulează singur la
pornirea consolei, de oriunde ar fi scris: un salut, o stare inițială, o verificare. Dacă
cheamă LLM-ul e alegerea ta: un `💬` fără text fix `📂` costă un apel la fiecare pornire, iar
`genesis check --hints` (și editorul) arată unde. Același lucru pentru agenții treziți de
evenimentele lui (`📡`): un salut fix nu costă nimic, o glumă contextuală costă. Ce face
programul de pornire nu cere salvarea sesiunii la ieșire.

### Pasul 2. O temă și conceptele ei

```kn
# habitats/studiu/index.kn
📄(paper: "Studiu", id: @HAB_STUDIU) {
    🧠(concept: "Repetiția spațiată", id: @STU_CON_SPATIATA) {
        🔑[ @Repetiție, "spaced repetition", "Anki" ]
        📝[ "Reiei materia la intervale tot mai mari, chiar înainte s-o uiți." ]
    }
    🧠(concept: "Pomodoro", id: @STU_CON_POMODORO) {
        🔑[ @Pomodoro, "25 de minute" ]
        📝[ "Blocuri de 25 de minute de lucru, cu 5 minute de pauză." ]
    }
}
```

- Titlul și cheile `🔑` intră în glosar: `has` le găsește în mesaje, `RECALL` aduce textul.
- Un text lung stă mai bine într-un `.md`: `🧠(concept: "...", id: @..., file: "notes/x.md")`.
  Comanda rămâne intrarea de index, iar textul e în notiță (§6).

### Pasul 3. Agentul: cine este

```kn
# agents/beast.kn
➡️ 👤(agent: "Beast", id: @STU_AGT_BEAST, temperature: 0.3) [ "Hank McCoy", "Hank" ] {
    🧩(stance: "Mentor răbdător") [ "erudit", "cald", "precis" ]
    📝[ "Te ajută să înveți: explică simplu, apoi verifică dacă ai înțeles." ]
    ☢️[ "Nu dă răspunsul la teme; dă pași." ]
}
```

Tot ce e fără `➡️` e identitate și intră în prompt. Un agent doar cu identitate răspunde deja:
cu un `💬` generat de LLM. `/prompt` arată exact ce a primit modelul.

### Pasul 4. Ce face la un mesaj

În corpul lui `👤`, după identitate:

```kn
    🔀(on: "INPUT") {
        # 1. exact și gratuit: un cuvânt anume
        ⚓️(condition: @INPUT ~ "^quiz|testează-mă|testeaza-ma") {
            🧬(op: "RECALL", target: @JOURNAL)
            💬(type: "Quiz", to: @USER) {
                📝[ "Pune trei întrebări scurte despre ce s-a discutat (Date.journal)." ]
            }
        }
        # 2. exact, prin glosar: mesajul pomenește un concept din tema Studiu
        ⚓️(condition: @INPUT has @HAB_STUDIU) {
            🧬(op: "RECALL", query: @INPUT, from: @HAB_STUDIU)
            💬(type: "Reply", to: @USER) {
                📝[ "Explică folosind conceptele aduse (Date.context)." ]
            }
        }
        # 3. după sens: un apel LLM, doar dacă nu s-a potrivit nimic mai sus
        ⚓️(condition: @INPUT ≈ "oboseală, lipsă de chef, nu mai pot să învăț") {
            💬(type: "Reply", to: @USER) {
                🎭(intent: "blând")
                📝[ "Propune o pauză scurtă și un singur pas mic pentru după." ]
            }
        }
        # 4. altfel
        ⚓️ {
            🧬(op: "RECALL", target: @JOURNAL)
            💬(type: "Reply", to: @USER) {
                📝[ "Răspunde pe scurt, ca un mentor." ]
            }
        }
    }
```

- Câștigă prima ramură potrivită. Pune întâi `~` și `has` (gratuite, mereu la fel), apoi `≈`,
  iar „altfel” la final.
- `~` e o expresie regulată și nu ignoră diacriticele: scrie ambele forme, ca mai sus.
- `📝` dintr-un `💬` e instrucțiunea pentru LLM; `📂` ar fi textul exact, fără LLM (§7).

### Pasul 5. Verifică

| Comandă         | Ce afli                                                              |
| --------------- | -------------------------------------------------------------------- |
| `genesis check [cale]` | din terminal, fără consolă și fără LLM: erorile (sintaxă, legături rupte, tot ce nu se potrivește cu schema limbajului: atribut necunoscut sau lipsă, câmpuri 🧱), avertismentele (de ex. o cheie care nu e în tabel) și, cu `--hints`, sugestiile: aliasurile românești ale cheilor și fațetele fără schemă (merg, dar apar în forma generică și nu se verifică); aceleași pe care le arată editorul |
| `/dry <mesaj>`  | ce ramură rulează și ce prompt primește fiecare agent, fără replici reale (doar trierea `≈` e reală) |
| `/explică <nume>` | cum e alcătuit un agent, fără să ruleze: fișa cu sursa fiecărei declarații, pașii ➡️ ignorați la moștenire, ramurile fiecărei reguli, ce face `/run` |
| `/programe` | tot ce rulează (are pași `➡️`) și de unde e chemat fiecare; `/explică` arată la fel „Folosit din” pentru un id |
| `/explică @INTRARE` | pentru o intrare de date: **ce primește un agent** când o aduce (textul exact, cu câte caractere din cele 4000) și **cine o poate aduce**: agentul în corpul căruia stă, un `RECALL @ID` (și pe lanțuri ca `@PLAYER::@TRAUMA::@VALUE`), o căutare `query:` cu `from:` care o cuprinde (după cuvinte sau după sens); „nimeni” înseamnă că nu ajunge în niciun prompt |
| `/trace`        | drumul ultimului mesaj prin arbore, cu scorurile `≈`                 |
| `/prompt`       | exact ce a primit modelul la ultimul răspuns                         |
| `/cost`         | cât a consumat sesiunea                                              |
| `/index`        | fișierele nelegate                                                   |
| `/parse <fișier>` | AST-ul, ca să vezi cum a înțeles parserul ce ai scris              |

### Pasul 6. Mai mulți agenți

| Vreau…                                      | Scriu                                                         | Vezi        |
| ------------------------------------------- | ------------------------------------------------------------- | ----------- |
| un agent să comenteze după altul            | `⚓️(event: "REPLY", condition: @EVENT::@FROM == @ID)`         | §5          |
| un semnal către mai mulți agenți            | un canal `🛰️` și `➡️ 📡(event: ..., listener: ...)`           | §5          |
| mai multe păreri, adunate într-un răspuns   | `📡(..., max: N)` și `💬(type: "Note", to: ...)`              | §5, Bilete  |
| o poveste în etape                          | o stare `📌` a scenei și reguli cu `@SELF::@STAGE`            | §5          |
| pași folosiți în mai multe locuri           | `📑(fragment: ..., id: @F)` și `➡️ @F(arg: ...)`              | §5, Funcții |
| aceeași regulă la mai mulți agenți          | un `📑` cu `@ARGS`, un tabel `🗂️` și `@F(each: @TAB)`         | §5, Tabele  |
| un calcul sau un efect în afara conversației | `➡️ 🧬(op: "NUME")` și `ops/nume.ts`                         | §7          |
| să continui a doua zi                       | `/session save`, apoi `/session load`                         | §5          |

### Greșeli frecvente

- **Un protocol care tace.** Ramura aleasă de un `🔀` e definitivă: dacă eșuează (de pildă
  un `➡️ 🔀` din protocolul chemat n-are nicio ramură potrivită), `🔀` de deasupra nu mai
  încearcă alta și nu răspunde nimeni. Un `➡️ 🔀` din ceva chemat cu `➡️ @ID` are nevoie de o
  ramură `⚓️ { … }` la final (`genesis check --hints` o cere), sau `🔀(fallthrough: true)` la
  cel care îl cheamă.
- **Un `📡` scris ca ascultător.** `📡(event: "X") { 💬 … }` emite evenimentul X, iar corpul
  lui nu rulează niciodată. Ca să reacționezi la X scrie `🔀(on: "X") { ⚓️ … }` sau
  `⚓️(event: "X") { … }`. `genesis check` îl semnalează.
- **Cheile din model dispar.** `🔑[ … ]` într-un agent înlocuiește `🔑`-ul modelului (același
  nume implicit, „Keys”). Ca să le aduni, dă-i un nume: `🔑(keys: "Storm") [ … ]`.
  `genesis check --hints` îl semnalează.
- **Date pe care nu le vede nimeni.** Un `📄`, un `⚙️` sau un `.md` legat există în workspace,
  dar ajunge la un agent doar pe trei drumuri: stă în corpul agentului (intră în prompt la
  fiecare mesaj), un pas `🧬(op: "RECALL")` din agent îl aduce înaintea răspunsului, sau o
  căutare `RECALL query: @INPUT, from: @COLECȚIE` îl găsește. Un `RECALL` dintr-un program
  `➡️ 📄`, fără un `💬` după el, nu duce nicăieri: contextul ține doar cât rulează pasul
  (`genesis check` îl semnalează). `/explică @ID` și hover-ul arată „Cine o poate aduce”.
- **Un RECALL pe părinte crezut întreg.** `RECALL @X` aduce descrierea lui X, legăturile,
  câmpurile, fațetele și textul lui `.md`, dar nu și intrările dinăuntrul lui (un tabel, un
  concept, un `📝` cu `file: "#Secțiune"`): fiecare are textul ei și se aduce separat
  (`@X::@TABEL`) sau printr-o căutare. Secțiunile luate de copii lipsesc și din textul lui X.
  Hover-ul pe `💬` arată exact ce are agentul în față acolo: fișa lui, fiecare RECALL de
  dinainte cu câte caractere aduce și ce lasă afară, căutările și jurnalul.
- **Un `.md` mare legat întreg.** Prompt-ul primește cel mult 4000 de caractere dintr-o intrare,
  deci finalul unui fișier lung se pierde. Leagă conceptele de secțiuni: `file: "x.md#Titlu"`.
- **Un pas fără `➡️` în afara unei ancore.** Direct în corpul unui `👤`, `📄` sau `📑`, un `💬`
  fără `➡️` e descriere: nu rulează. Într-o `⚓️` e pas și fără `➡️`.
- **`➡️ @CONCEPT` fără un `💬` după.** Un concept fără pași chemat cu `➡️` intră în context, ca un
  RECALL; îl vede doar un `💬` de după el (sau răspunsul agentului care îl cheamă). Într-un
  program, fără niciun `💬` după, ce aduce se pierde (încărcarea avertizează).
- **Un program fără `➡️` în față.** Un `📄` fără `➡️` la începutul unui fișier importat e un
  habitat (apare la `/habitats`); un program (o masă, un protocol) are `➡️ 📄`. Dacă un habitat
  are pași `➡️` direct în corp, încărcarea avertizează: ori e un program (pune `➡️` în fața
  declarației), ori pașii trebuie mutați într-un program sau un fragment.
- **Două `🔀(on: "INPUT")` la același agent.** Rulează amândouă, deci agentul răspunde de două
  ori. Pune toate ramurile într-un singur `🔀`.
- **Un câmp citit dintr-o fațetă cu nume dublu.** Două `🩺(type: "Utility")` în aceeași
  intrare se numesc amândouă `UTILITY`: `@X::@UTILITY` o găsește doar pe prima. Pune-le `id:`.
- **O listă cu `value:`.** Lista își ia valorile din date: `📌(set: "X", type: "list") [ "a" ]`.
- **O fațetă cu schemă scrisă ca înainte.** După ce scrii `🧱(facet: ..., emoji: "🩺")`, orice
  `🩺` din workspace trebuie să respecte schema: un atribut pe care nu l-ai declarat e eroare.
  Declară-l cu `📥(param: ...)` sau scoate-l.
- **Un export cu alt nume.** `🧱(facet: "Abilitate", file: "reguli.ts")` caută `Abilitate`,
  `abilitate` sau `default`. Un `export function ability` nu e găsit: `genesis check` spune ce
  nume a căutat.
- **O `⚓️` ca `if` într-un șir de pași.** Direct în corpul unei comenzi, o `⚓️` cu `condition:`
  e o regulă: rulează când condiția devine adevărată, nu când trece execuția pe lângă ea. Ca
  pas, `➡️ ⚓️(...)` e o gardă: dacă e falsă, pasul eșuează și pașii de după nu mai rulează.
  Pentru „dacă, altfel” folosește `➡️ 🔀 { ⚓️(condition: ...) { ... } ⚓️ { ... } }`.
- **Un parametru propriu cu `each:`.** `➡️ @FRG(each: @LISTA)` dă fiecare valoare în
  `@ARGS::@ITEM`, nu într-un parametru cu alt nume.
- **Un rezultat pe care LLM-ul nu-l vede.** O operație fără cod (`🧬(op: "RATEAZA")`) apare
  doar în `/trace`. Ce trebuie să povestească GM-ul se scrie cu `📌`: schimbările de stare și
  aruncările ajung în fapte.
- **Un `#` folosit ca etichetă.** `#` e doar comentariu; etichetele sunt `🔑[ ... ]`.
- **Un `≈` prea larg sau prea îngust.** Prea larg prinde orice mesaj, prea îngust nu prinde
  nimic. Scrie 3–6 situații concrete, separate prin virgulă. `/dry` arată scorul și motivul;
  `pnpm eval:triere` măsoară pe mai multe mesaje.

### Mai puține fișiere

Fișierele `.kn` sunt harta, iar câte sunt e alegerea ta: `file:` importă un fișier sau un
dosar oriunde, deci gruparea nu schimbă ce face programul. Regula: **un fișier = ce editezi
împreună.**

**1. Concepte mici din aceeași temă: un singur fișier.** Ca `Studiu` de la pasul 2: mai multe
`🧠` într-un `📄`. Glosarul și `RECALL` le văd la fel, oricum ar fi împărțite.

**2. Un mecanism care atinge mulți agenți: o scenă cu roluri.** O regulă a unui agent nu
trebuie scrisă în fișa lui: poate sta într-o scenă, în rolul lui, `👤(actor: @ID)`. Regulile
unui rol ascultă mereu, ca ale agentului (§5), iar promptul vine tot din fișa lui:

```kn
# Wade închide orice ședință, fără să-i atingi fișa
👤(actor: @AGT_WADE) {
    ⚓️(event: "COUNCIL_END") {
        💬(type: "Reply", to: @USER) { 📝[ "Gluma ședinței: o singură replică." ] }
    }
}
```

**3. Roluri care seamănă: o funcție și un tabel.** Când mai mulți agenți au aceeași regulă și
diferă doar câteva valori, regula se scrie o dată, ca funcție, iar valorile stau într-un tabel:

```kn
# sedinta.kn: toată ședința, într-un loc
📄(paper: "Ședința", id: @PAP_SEDINTA) {
    🗂️(table: "Membrii", id: @TAB_MEMBRI) {
        🔹(key: @AGT_STORM, prag: "echipă, oameni, conflict între colegi", unghi: "Ce simt oamenii.")
        🔹(key: @AGT_MAGNETO, prag: "o decizie de putere, a nu ceda", unghi: "Ce nu se negociază.")
    }
    🛰️(listener: "Ședința", id: @LST_SEDINTA) [ @TAB_MEMBRI ]

    📑(fragment: "Membru", id: @FRG_MEMBRU) {
        ⚓️(event: "COUNCIL", condition: @INPUT ≈ @ARGS::@PRAG) {
            💬(type: "Note", to: @AGT_CYPHER) {
                📝[ "Biletul tău: 2-3 fraze, din perspectiva ta.", @ARGS::@UNGHI ]
            }
        }
    }
    @FRG_MEMBRU(each: @TAB_MEMBRI)

    # Wade nu e în canal: COUNCIL_END pleacă spre toți
    👤(actor: @AGT_WADE) {
        ⚓️(event: "COUNCIL_END") {
            💬(type: "Reply", to: @USER) { 📝[ "Gluma ședinței: o singură replică." ] }
        }
    }
}
```

Un membru nou înseamnă un rând în tabel; canalul și regula lui vin de acolo, iar fișa
personajului rămâne neatinsă. Convocarea (`➡️ 📡(event: "COUNCIL", ..., max: 4)`) rămâne în
ramura lui Cypher, pentru că face parte din `🔀(on: "INPUT")`-ul lui.

**4. Personaje care există doar într-o scenă: definite în scenă.** În
[`code_monkey.kn`](examples/scenes/code_monkey.kn), Rob și recepționera nu au fișe proprii.

**5. Ce au în comun mai mulți agenți: un template.** `👤(template: ..., id: @T)` și, în fiecare
agent, `🔗(type: "Inheritance") [ @T ]` (vezi [`absurd_overdrive.kn`](examples/scenes/absurd_overdrive.kn)).
Template-ul dă trăsăturile comune, iar agentul are prioritate. Nu pune un `🔀(on: "INPUT")` și
în template, și în agent, din același motiv ca mai sus.

**6. Pași repetați: un fragment.** `📑(fragment: ..., id: @F) { ➡️ ... }`, chemat cu `➡️ @F`
sau, cu argumente, `➡️ @F(cine: @EVENT::@FROM)`.

Ce nu merită comasat:

- **fișa unui personaj important**: o editezi des, iar `/card merge` scrie completările în ea;
- **textul lung**: rămâne în `.md`, iar `.kn` doar îl indexează;
- **sesiunile**: se încarcă doar la cerere, deci stau separat.

## 12. Ghid: un joc de la zero

Un joc de rol se scrie la fel ca orice program KN: regulile sunt scheme `🧱`, mecanica e
stare și zaruri, iar un agent GM povestește. Exemplul complet e
[`docs/ttrpg/`](ttrpg/) („Danger Room”, un sistem d20 original): `genesis -w docs/ttrpg`,
apoi `/run @DR_LUPTA` și „Danger Room, atac”.

**Principiul: harness-ul decide, LLM-ul povestește.** Zarurile, HP-ul și cooldown-urile se
calculează în KN și în `.ts`, cu seed. GM-ul primește rezultatele ca fapte (`Date.mechanics`)
și nu le poate schimba.

### Pasul 1. Sistemul: zarul, tipul, fațetele

```kn
🧱(dice: "d20", roll: "1d20") {
    🎯(on: 20, then: "keep", label: "critic")
}
🧱(function: "modificator", file: "reguli.ts") { 📥(param: "scor", type: "number") }
🧱(struct: "Combatant", id: @DR_TYP_COMBATANT) {
    📌(set: "HP", type: "number")
    📌(set: "CA", type: "number", value: 10)
}
🧱(facet: "Atac", emoji: "⚔️", name: "attack") {
    📥(param: "attack", required: true)
    📥(param: "bonus", type: "number")
    📥(param: "damage", required: true, doc: "notație de zar")
}
```

Un zar cu nume devine o funcție în expresii: `d20("atac")` aruncă și întoarce totalul, iar
ultimul argument, opțional, e eticheta din trace și din fapte. Parametrii `📥` ai zarului vin
înaintea etichetei, în ordine, și intră în notație cu `{nume}`. O verificare „atribut +
abilitate + 1d10 contra DV” se scrie așa:

```kn
🧱(dice: "check", roll: "1d10+{stat}+{skill}") {
    📥(param: "stat", type: "number")
    📥(param: "skill", type: "number")
    🎯(on: 10, then: "+1d10", label: "critic")
    🎯(on: 1, then: "-1d10", label: "eșec critic")
}
```

```kn
📌(set: "REZULTAT", value: check(@PLAYER::@TECH, @PLAYER::@ELECTRONICS, "spargere"))
🔀 {
    ⚓️(condition: @SELF::@REZULTAT >= @SELF::@DV) { … }
    ⚓️ { … }
}
```

Aruncă întâi, într-un `📌`, apoi compară. Așa rezultatul ajunge în fapte („🎲 spargere:
1d10+6+4: 7 = 17”), iar zarul se aruncă o singură dată. O condiție se poate evalua de mai
multe ori, iar un zar scris în ea ar arunca la fiecare evaluare. Regulile `🎯` se uită la
primul grup de zaruri (`1d10`), nu la total. Când atributul și abilitatea vin direct de pe
fișă, ajunge o adunare; o funcție `.ts` (ca `modificator`) e pentru un calcul.

Un sistem cu alt zar (2d6, un pool de d10) schimbă doar `roll:` și regulile `🎯`. Ce nu se poate
scrie declarativ (o abilitate cu cooldown, un calcul) merge în `reguli.ts` (§5, „Cod din
workspace”).

### Pasul 2. Combatanții, cu un model

```kn
🔓(asset: "Santinelă", id: @DR_T_SANTINELA, template: true, type: @DR_TYP_COMBATANT) {
    📌(set: "HP", value: 12)
    ⚔️(attack: "Laser", bonus: 1, damage: "1d6+1")
}
🔓(asset: "Santinela Alfa", id: @DR_SANTINELA_1) { 🔗(type: "Inheritance") [ @DR_T_SANTINELA ] }
```

Fiecare minion are starea lui; atributele fațetelor se citesc cu
`@DR_SANTINELA_1::@LASER::@DAMAGE`.

Personajul tău e un jucător, `👤(player: "Kurt", id: @DR_PC_KURT, type: @DR_TYP_COMBATANT)`:
cât scrii tu, `@PLAYER` e fișa lui (§5, „Jucători”), deci regulile GM-ului merg pentru orice
jucător.

### Pasul 3. O acțiune: un fragment cu `🔀`

```kn
📑(fragment: "Atacul jucătorului", id: @DR_FRG_ATAC) {
    📥(param: "tinta", type: "ref")
    ➡️ 📌(set: "ATAC", target: @PLAYER, value: d20("atac") + modificator(@PLAYER::@FOR))
    ➡️ 🔀 {
        ⚓️(condition: @PLAYER::@ATAC >= @ARGS::@TINTA::@CA) {
            📌(set: "HP", target: @ARGS::@TINTA, value: @ARGS::@TINTA::@HP - roll("1d8+2", "daune"))
        }
        ⚓️ { 📌(set: "REZULTAT", target: @PLAYER, value: "ratează") }
    }
}
```

Un rezultat pe care GM-ul trebuie să-l știe se scrie ca stare (`REZULTAT`): orice `📌` ajunge
în fapte, pe când o operație narativă apare doar în `/trace`.

### Pasul 4. GM-ul și sfârșitul luptei

GM-ul e un agent cu un `🔀(on: "INPUT")`: o ramură pe acțiune, fiecare cu pașii ei și un
`💬(to: @USER)` la final. Sfârșitul luptei e o **regulă a scenei**: o `⚓️` cu `condition:` în
corpul `📄`-ului, care rulează singură când condiția devine adevărată:

```kn
⚓️(condition: @DR_SANTINELA_1::@HP <= 0 and @DR_SANTINELA_2::@HP <= 0) {
    📌(set: "STARE", target: @DR_LUPTA, value: "victorie")
}
```

Un NPC-agent (Cyclops în exemplu) ascultă `REPLY` și intervine doar când o condiție pe stare e
adevărată.

### Pasul 5. O misiune: stări și tranziții

O misiune scrisă ca diagramă de stări (un FSM: „din Downtime, la indiciu, mergi la bar”) se
scrie cu piese pe care le ai deja:

| FSM | KN |
| --- | --- |
| o stare | un `📄`: textul scenei, NPC-ii ei, `🔗(type: "Next")` spre stările următoare |
| starea activă | o variabilă a GM-ului: `📌(set: "ACTIVE_MISSION", value: @STARE)` |
| o tranziție | `🔀(on: "EVENIMENT")` cu o condiție pe starea de plecare |
| acțiunea la intrare | `➡️ @STARE`: pașii `➡️` ai scenei rulează o dată, la tranziție, cu vocea GM-ului |
| ce știe GM-ul cât stă în stare | `RECALL` pe variabilă: aduce starea activă întreagă |

```kn
📄(paper: "Downtime", id: @MSN_DOWNTIME) {
    📝[ "Echipa se odihnește. Un fixer sună cu un pont." ]
    🔗(type: "Next") [ @MSN_BAR ]
}
📄(paper: "La bar", id: @MSN_BAR) {
    📝[ "Barul e plin; o bandă rivală așteaptă la masa din colț." ]
    🔗(type: "Next") [ @MSN_DOWNTIME ]
    # la intrare: cine cheamă scena (GM-ul) descrie locul
    ➡️ 🧬(op: "RECALL", target: @MSN_BAR)
    ➡️ 💬(to: @USER) { 📝[ "Descrie intrarea echipei în bar." ] }
}
👤(agent: "GM", id: @GM) {
    📌(set: "ACTIVE_MISSION", value: @MSN_DOWNTIME)
    # tranziția: Downtime --FOLLOW_CLUE--> La bar
    🔀(on: "FOLLOW_CLUE") {
        ⚓️(condition: @SELF::@ACTIVE_MISSION == @MSN_DOWNTIME) {
            📌(set: "ACTIVE_MISSION", value: @MSN_BAR)
            ➡️ @MSN_BAR
        }
    }
    🔀(on: "INPUT") {
        ⚓️(condition: @SELF::@ACTIVE_MISSION == @MSN_DOWNTIME and @INPUT ≈ "urmăm indiciul") {
            📡(event: "FOLLOW_CLUE")
        }
        ⚓️ {
            🧬(op: "RECALL", target: @GM::@ACTIVE_MISSION)
            💬(to: @USER)
        }
    }
}
```

- **Evenimentul singur nu e tranziția.** Tranziția e perechea „stare de plecare +
  eveniment”: condiția pe `ACTIVE_MISSION` face ca `FOLLOW_CLUE` să nu mai mute nimic după ce
  ești la bar.
- **Evenimentul îl emite harness-ul, nu LLM-ul.** O ramură `🔀(on: "INPUT")` recunoaște
  intenția jucătorului și emite `📡`; LLM-ul doar povestește ce s-a schimbat.
- **`RECALL @GM::@ACTIVE_MISSION`** aduce textul stării active și legăturile ei („Legătură
  (Next): Downtime”): GM-ul știe unde e echipa și ce poate urma.
- **NPC-ii reacționează doar în starea lor**: pune aceeași condiție pe reacțiile lor
  (`@GM::@ACTIVE_MISSION == @MSN_BAR`). Altfel, un `⚓️(event:)` ascultă în orice stare.
- **Multe tranziții:** scrie-le ca rânduri într-un tabel `🗂️` (`🔹(key: …, from: @…, event:
  "…", to: @…)`) și aplică-le cu un singur fragment, în loc de câte o `⚓️` pentru fiecare.

`/trace` arată drumul: `📡 FOLLOW_CLUE`, ramura aleasă, `📌 GM::ACTIVE_MISSION = "MSN_BAR"` și
`în context: @MSN_BAR (din @GM::@ACTIVE_MISSION)`.

### Pasul 6. Verifică și joacă

`genesis check docs/ttrpg` verifică schemele, tipurile, apelurile și exporturile din `.ts`.
`/dry Danger Room, atac` arată ramura și aruncările fără să le consume. Un test cu seed fix (vezi
`packages/core/test/ttrpg.test.ts`) dă la fiecare rulare aceleași aruncări și același HP.
