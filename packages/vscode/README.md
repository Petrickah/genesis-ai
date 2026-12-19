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
- **Hover** pe `@ID` (rezumatul de la `/explică`), pe un emoji sau pe o cheie;
  **Ctrl+click** duce la declarație; **Find All References**; **Outline** cu entitățile fișierului.

Workspace-ul e primul dosar cu `index.kn`, căutat de la fișierul deschis în sus.

## Construire și instalare

```sh
pnpm --filter genesis-kn package          # face packages/vscode/genesis-kn.vsix
code --install-extension packages/vscode/genesis-kn.vsix
```

Dacă `.kn` era asociat cu alt limbaj în setări (`"files.associations": { "*.kn": "coffeescript" }`),
scoate asocierea, ca fișierele să folosească limbajul `kn`.
