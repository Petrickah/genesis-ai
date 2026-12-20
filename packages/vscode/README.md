# GenesisAI KN-DSL

Extensia VS Code pentru programele `.kn` ale GenesisAI (Krakoa Nexus DSL).

- **Culori**: comenzile, fațetele, cheile (și cele cu diacritice, ca `în:`), referințele
  `@ID::@CÂMP`, regex-urile după `~`, operatorii `≈ ~ and or not has`.
- **Verificări**, la tastare: sintaxa, legăturile rupte, atributele necunoscute sau lipsă,
  câmpurile tipurilor 🧱, membrii unui tabel. Sunt aceleași probleme pe care le arată
  `genesis check` și consola, pentru că vin din același cod. Un alias românesc al unei chei de
  limbaj e o sugestie, cu reparare automată spre numele englez.
- **Completare**: un cuvânt la început de rând (`write`, `spune`, `recall`, `select`, `struct`,
  ...) devine comanda cu emoji-ul ei; `@` propune id-urile reale din workspace; `@X::@`
  propune membrii lui X, la orice adâncime; în `( )`, atributele comenzii sau ale operației.
- **Simboluri greu de tastat**: `\` urmat de nume, oriunde pe rând: `\approx` (sau `\aprox`,
  `\sens`) → `≈`, `\step` / `\pas` → `➡️`, `\match` → `~`, `\chat` / `\spune` → `💬`,
  `\op` → `🧬`, `\struct` → `🧱` și așa mai departe pentru toate emoji-urile limbajului.
- **Iconițe după fel**: comandă, simbol, agent, concept, program, fragment, tabel, tip 🧱,
  câmp, atribut, fațetă, rând, coloană, cheie de limbaj, parametru, câmp de eveniment.
- **Hover** pe `@ID` (rezumatul de la `/explică`: pentru date, ce primește agentul și cine o poate aduce; plus primele rânduri din `.md`-ul sau
  secțiunea legată cu `file:`, cu link spre rând), pe `💬` (ce are agentul în față acolo: fișa lui, ce au adus RECALL-urile de dinainte și ce lasă afară), pe `file: "…"`, pe un emoji sau pe o cheie;
  **Ctrl+click** duce la declarație (pe `file:`, la fișier sau la heading-ul secțiunii); **Find All References**; **Outline** ierarhic: entitățile fișierului, fiecare în cea care o conține.

- **Limbajul workspace-ului**: fațetele, operațiile, funcțiile și zarurile declarate cu `🧱`
  se completează și se verifică la fel ca cele de bază, iar hover-ul arată documentația din
  schemă. Fațetele cu schemă și funcțiile din workspace au culorile lor (semantic tokens).
- **Semnătura** unei funcții (`modificator(scor)`, `roll(notation, etichetă?)`) sau a unui
  fragment chemat cu `➡️ @FRG(`, cu argumentul curent.
- **Ctrl+click** pe un apel de funcție, pe emoji-ul unei fațete cu cod sau pe `op: "NUME"`
  duce la exportul din `.ts`.
- **Reparații rapide**: un atribut cerut de schemă sau un câmp cerut de tipul 🧱 se adaugă
  cu un clic (`💡`).
- **Moștenire**: după `🔗(type: "Inheritance") [ @`, modelele (`template: true`) vin
  primele; un membru moștenit arată din ce model vine.

Workspace-ul e primul dosar cu `index.kn`, căutat de la fișierul deschis în sus (cel mai de
sus, dacă sunt mai multe).

## Codul `.ts` al schemelor

Serverul rulează cu `node` din PATH (setarea **`genesis.nodePath`**). Un Node 23.6+ știe
TypeScript, deci editorul încarcă și codul schemelor: o eroare de sintaxă în `reguli.ts` și
regulile `check(fațetă)` apar ca diagnostice. Dacă `node` nu se găsește, serverul rulează cu
Node-ul din VS Code și verifică exporturile doar din text.

**Codul rulează doar într-un dosar de încredere** (Workspace Trust). Într-un dosar fără
încredere, editorul verifică tot ce ține de `.kn`, dar nu execută niciun `.ts`.

## Construire și instalare

```sh
pnpm --filter genesis-kn package          # face packages/vscode/genesis-kn.vsix
code --install-extension packages/vscode/genesis-kn.vsix
```

Dacă `.kn` era asociat cu alt limbaj în setări (`"files.associations": { "*.kn": "coffeescript" }`),
scoate asocierea, ca fișierele să folosească limbajul `kn`.
