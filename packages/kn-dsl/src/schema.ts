// Registrul limbajului: ce emoji-uri, chei și operații știe KN-DSL. E singura sursă
// pentru aliasurile cheilor (`KEY_ALIASES`), pentru verificările de la încărcare și
// pentru completarea din editor. Numele canonice sunt în engleză; aliasurile (în
// română) rămân valide, dar editorul le propune pe cele canonice.

/** Ce fel de valoare primește un atribut. */
export type AttrType =
  "text" | "number" | "bool" | "ref" | "expr" | "list" | "any";

/** O cheie a limbajului: numele canonic, celelalte nume și ce înseamnă. */
export interface KeySpec {
  /** Aliasurile, fără diacritice (`condiție` se scrie și așa, dar aici e `conditie`). */
  aliases: readonly string[];
  doc: string;
}

/** Un atribut al unei comenzi sau al unei operații. */
export interface AttrSpec {
  /** Numele canonic (o cheie din `KEYS` sau o cheie proprie comenzii). */
  name: string;
  type: AttrType;
  /** Lipsa lui e o problemă. */
  required?: boolean;
  /** Valorile cunoscute (pentru completare). */
  values?: readonly string[];
  /** Ce înseamnă fiecare valoare (dintr-o schemă: `🔹(key: "READY", doc: "...")`). */
  docs?: Readonly<Record<string, string>>;
  /**
   * Atributul vine dintr-o schemă `🧱` a workspace-ului: tipul și valorile se verifică
   * (o valoare din afara listei e avertisment; cu `strict`, eroare).
   */
  schema?: boolean;
  /** Un parametru de apel al unei fațete (`📥(call: true)`), nu un atribut al ei. */
  call?: boolean;
  strict?: boolean;
  /** Ce face, într-un rând (implicit, descrierea cheii din `KEYS`). */
  doc?: string;
}

/** Un emoji: o comandă de nucleu (rulează) sau o fațetă (descrie). */
export interface EmojiSpec {
  /** Emoji-ul fără variation selector (U+FE0F), cum apare în AST. */
  emoji: string;
  name: string;
  /** Runtime-ul îi rulează pașii / îl execută. Celelalte sunt fațete. */
  runnable: boolean;
  /** Atributele în afara celor cunoscute sunt permise (fațete, date, payload). */
  open: boolean;
  /** O fațetă obișnuită: o schemă `🧱(facet:)` din workspace o poate redefini. */
  facet?: boolean;
  doc: string;
  attrs: readonly AttrSpec[];
  /**
   * Cheile care dau numele comenzii (Convenția Krakoan: numele stă primul). Implicit, primul
   * atribut din `attrs`; `[]` = comanda n-are nume.
   */
  names?: readonly string[];
  /**
   * Felurile comenzii, care se exclud (`👤` e agent, model, jucător sau actor): cheia de nume
   * a fiecărui fel și atributele care au sens pentru el. Cheile felurilor sunt și numele.
   */
  kinds?: Readonly<Record<string, readonly string[]>>;
}

/** O operație `🧬(op: "NUME")` care vine cu GenesisAI. */
export interface OpSpec {
  name: string;
  doc: string;
  attrs: readonly AttrSpec[];
}

/** Un șablon de completare: scrii cuvântul, primești comanda cu emoji-ul ei. */
export interface Snippet {
  /** Cuvintele care îl aduc (în engleză și în română). */
  words: readonly string[];
  label: string;
  /** Textul, în sintaxa de snippet a VS Code (`$1`, `${1:implicit}`, `$0`). */
  body: string;
  doc: string;
}

/** Cheile limbajului: numele canonic → aliasurile și sensul. */
export const KEYS: Readonly<Record<string, KeySpec>> = {
  id: { aliases: [], doc: "numele unic al comenzii: se referă cu @ID" },
  file: {
    aliases: ["fisier"],
    doc: "conținutul vine dintr-un fișier .md, .kn sau un dosar",
  },
  paper: { aliases: ["foaie"], doc: "titlul unei foi 📄" },
  concept: { aliases: [], doc: "titlul unui concept 🧠" },
  agent: { aliases: [], doc: "numele agentului" },
  template: {
    aliases: ["sablon"],
    doc: "un model: se moștenește (🔗 Inheritance), nu rulează și nu apare în căutări",
  },
  call: {
    aliases: ["apel"],
    doc: "📥 dintr-o schemă de fațetă: parametrul vine la apel, nu la declarare",
  },
  hide: {
    aliases: ["ascunde"],
    doc: "coloanele unui tabel 🗂️ care nu intră în prompt, despărțite prin virgulă",
  },
  prompt: {
    aliases: [],
    doc: "prompt: false: structura e pentru execuție, nu intră singură în prompt (doar printr-un RECALL pe ea)",
  },
  player: {
    aliases: ["jucator"],
    doc: "un jucător: personajul unui om (fără LLM); @PLAYER e cel care scrie acum",
  },
  actor: {
    aliases: ["rol"],
    doc: "rolul unui agent într-o scenă (@ID-ul agentului)",
  },
  fragment: { aliases: [], doc: "titlul unui fragment 📑" },
  struct: { aliases: ["structura"], doc: "numele unui tip de date 🧱" },
  facet: {
    aliases: ["fateta"],
    doc: "o schemă 🧱 pentru o fațetă: numele ei (emoji: spune care)",
  },
  emoji: { aliases: [], doc: "emoji-ul fațetei descrise de schemă" },
  name: {
    aliases: ["nume"],
    doc: "ce atribut dă numele fațetei, pentru @X::@NUME",
  },
  symbol: {
    aliases: ["simbol"],
    doc: "cuvântul pentru \\cuvânt în editor și în consolă",
  },
  strict: {
    aliases: [],
    doc: "o valoare din afara listei e eroare, nu avertisment",
  },
  function: {
    aliases: ["functie"],
    doc: "o schemă 🧱 pentru o funcție din expresii",
  },
  dice: {
    aliases: ["zar", "zaruri"],
    doc: "o schemă 🧱 pentru zarurile jocului",
  },
  data: {
    aliases: ["date"],
    doc: "📥 într-o schemă: ce fel de valori are lista `[ ]`",
  },
  doc: { aliases: ["descriere"], doc: "ce înseamnă, într-un rând" },
  required: {
    aliases: ["obligatoriu"],
    doc: "📥 într-o schemă: lipsa atributului e eroare",
  },
  label: { aliases: ["eticheta"], doc: "numele afișat" },
  roll: {
    aliases: ["arunca"],
    doc: "🧱(dice:): notația zarurilor (1d20, 1d10, Nd6>=5)",
  },
  then: {
    aliases: ["atunci"],
    doc: "🎯: ce se întâmplă (+1d10, -1d10, reroll, keep)",
  },
  table: { aliases: ["tabel"], doc: "titlul unui tabel 🗂️" },
  key: { aliases: ["cheie"], doc: "cheia unui rând 🔹" },
  each: {
    aliases: ["fiecare", "foreach", "for_each", "pentru_fiecare"],
    doc: "cheamă fragmentul o dată pentru fiecare rând al tabelului",
  },
  for: { aliases: ["pentru"], doc: "agentul pentru care se cheamă fragmentul" },
  param: {
    aliases: ["parametru", "parameter"],
    doc: "numele unui parametru 📥",
  },
  source: { aliases: ["sursa"], doc: "de unde vine conținutul" },
  model: { aliases: [], doc: "modelul LLM al agentului" },
  temperature: {
    aliases: ["temperatura"],
    doc: "temperatura LLM-ului (0 = consecvent)",
  },
  type: {
    aliases: ["tip"],
    doc: "felul comenzii (Note, Inheritance, ...) sau tipul ei 🧱 (@TIP)",
  },
  to: {
    aliases: ["catre"],
    doc: "cui îi vorbește 💬 (implicit utilizatorului)",
  },
  from: { aliases: ["de_la", "din"], doc: "de unde citește operația" },
  content: { aliases: ["continut"], doc: "textul exact" },
  set: { aliases: ["variabila"], doc: "numele variabilei 📌" },
  value: {
    aliases: ["valoare"],
    doc: "valoarea variabilei sau a parametrului",
  },
  add: { aliases: ["adauga"], doc: "adaugă o valoare în lista variabilei" },
  remove: {
    aliases: ["scoate", "sterge"],
    doc: "scoate o valoare din lista variabilei",
  },
  clear: { aliases: ["goleste"], doc: "golește lista variabilei" },
  target: { aliases: ["tinta"], doc: "asupra cui lucrează (@ID)" },
  query: { aliases: ["cautare"], doc: "textul după care caută" },
  limit: { aliases: ["limita"], doc: "câte rezultate, cel mult" },
  event: { aliases: ["eveniment"], doc: "numele evenimentului" },
  condition: {
    aliases: ["conditie"],
    doc: "expresia care trebuie să fie adevărată",
  },
  anchor: {
    aliases: ["ancora"],
    doc: "un principiu fix (ancoră fără condiție)",
  },
  on: { aliases: ["la"], doc: "pe ce rulează selecția (INPUT, un eveniment)" },
  best: {
    aliases: ["cel_mai_potrivit", "cea_mai_potrivita"],
    doc: "dintre ramurile adevărate o alege pe cea cu scorul ≈ cel mai bun (o potrivire exactă bate orice ≈)",
  },
  random: {
    aliases: ["aleator", "la_intamplare"],
    doc: "dintre ramurile adevărate alege una la întâmplare (zarul sesiunii, cu seed)",
  },
  once: {
    aliases: ["o_data", "o_singura_data"],
    doc: "ancora rulează o singură dată pe sesiune (decoratorul Once)",
  },
  cooldown: {
    aliases: ["pauza"],
    doc: "după ce a rulat, ancora așteaptă atâtea ture (@TURN) până poate rula din nou",
  },
  chance: {
    aliases: ["sansa"],
    doc: "probabilitatea (0–1) ca ancora să ruleze când condiția e adevărată (zarul sesiunii)",
  },
  keys: {
    aliases: ["chei"],
    doc: "numele unei liste 🔑: alt nume decât cea moștenită o adaugă, nu o înlocuiește",
  },
  until: {
    aliases: ["pana_cand"],
    doc: "🔁 se oprește cu succes când condiția devine adevărată (verificată după fiecare tură)",
  },
  while: {
    aliases: ["cat_timp"],
    doc: "🔁 repetă cât timp condiția e adevărată (verificată înaintea fiecărei ture)",
  },
  fallthrough: {
    aliases: ["mai_departe", "cascada"],
    doc: "o ramură care eșuează lasă loc următoarei (Selector clasic)",
  },
  listener: { aliases: ["canal"], doc: "canalul de evenimente 🛰️" },
  max: { aliases: [], doc: "câți abonați răspund, cel mult" },
  intent: { aliases: ["intentie"], doc: "intenția / tonul" },
  stance: { aliases: ["atitudine"], doc: "atitudinea" },
  critical: { aliases: ["critic"], doc: "ce e critic" },
  op: { aliases: ["operatie"], doc: "numele operației 🧬" },
  part: { aliases: ["parte"], doc: "partea unui cântec 🎵" },
  status: { aliases: ["stare"], doc: "starea descrisă" },
  semantic: {
    aliases: ["sens", "dupa_sens"],
    doc: "caută după sens, nu după cuvinte",
  },
  optional: {
    aliases: [],
    doc: "dacă nu găsește nimic, ramura merge mai departe",
  },
  memory: {
    aliases: ["memorie"],
    doc: "foaia e rădăcina memoriei pe termen lung",
  },
  main: {
    aliases: ["principal"],
    doc: "habitatul sau agentul cu care pornește consola (altfel, primul găsit)",
  },
  prefix: { aliases: [], doc: "prefixul id-urilor din memorie" },
  digests: {
    aliases: ["rezumate"],
    doc: "grupul ține rezumatele conversațiilor",
  },
  group: { aliases: ["grup"], doc: "grupul de memorie al amintirii" },
  tags: { aliases: ["etichete"], doc: "etichetele unei amintiri" },
  updated: { aliases: ["actualizat"], doc: "ziua ultimei schimbări" },
  journal: {
    aliases: ["jurnal"],
    doc: "aduce jurnalul sesiunii în context (false = nu)",
  },
  format: {
    aliases: [],
    doc: "forma răspunsului: verses (strofe între replici) sau song (un cântec, cântat de un model de muzică)",
  },
  in: {
    aliases: [],
    doc: "unde scrie WRITE: un habitat (@HABITAT = cel activ)",
  },
  direct: { aliases: [], doc: "fără ciornă: scrie direct" },
  text: {
    aliases: [],
    doc: "textul de scris (WRITE); într-o schemă 🧱(facet:), cum apare fațeta în prompt",
  },
  chapter: { aliases: ["capitol"], doc: "capitolul unei sesiuni" },
  habitat: { aliases: [], doc: "habitatul unei sesiuni" },
};

/** Cheile limbajului cu aliasurile lor, pentru `canonicalKey`. */
export const KEY_ALIASES: Readonly<Record<string, readonly string[]>> =
  Object.fromEntries(
    Object.entries(KEYS)
      .filter(([, k]) => k.aliases.length)
      .map(([name, k]) => [name, k.aliases]),
  );

const a = (
  name: string,
  type: AttrType,
  extra: Omit<AttrSpec, "name" | "type"> = {},
): AttrSpec => ({ name, type, ...extra });

/** Atributele pe care le poate avea orice comandă. */
export const COMMON_ATTRS: readonly AttrSpec[] = [
  a("id", "ref"),
  a("file", "text"),
  a("template", "bool", {
    doc: "un model: se moștenește, nu rulează și nu apare în căutări",
  }),
  a("prompt", "bool", {
    doc: "false: date de execuție (rutare, reguli), nu intră în prompt decât printr-un RECALL explicit",
  }),
];

/** Emoji-urile cunoscute: nucleul, apoi fațetele obișnuite. */
export const EMOJIS: readonly EmojiSpec[] = [
  {
    emoji: "📄",
    name: "paper",
    runnable: true,
    open: true,
    doc: "o foaie: namespace pentru orice; indexul unui habitat; cu ➡️, un program",
    attrs: [
      a("paper", "text"),
      a("memory", "bool"),
      a("main", "bool", { doc: "habitatul cu care pornește consola" }),
      a("semantic", "bool", {
        doc: "programul unui agent: biblioteca se caută după sens, nu intră toată",
      }),
      a("prefix", "text"),
      a("habitat", "ref"),
      a("chapter", "text"),
    ],
  },
  {
    emoji: "🧠",
    name: "concept",
    runnable: true,
    open: true,
    doc: "o unitate de cunoaștere; cu pași, rulează când e chemat",
    attrs: [
      a("concept", "text"),
      a("source", "text"),
      a("type", "ref", { doc: "tipul ei 🧱: primește câmpurile lui" }),
      a("group", "ref"),
      a("tags", "text"),
      a("updated", "text"),
    ],
  },
  {
    emoji: "👤",
    name: "agent",
    runnable: true,
    open: true,
    doc: "un agent: identitate, pași și reguli",
    kinds: {
      agent: ["model", "temperature", "journal", "main", "type"],
      template: ["model", "temperature", "journal", "type"],
      player: ["type"],
      actor: [],
    },
    attrs: [
      a("agent", "text"),
      a("template", "text"),
      a("player", "text", {
        doc: "un personaj jucat de un om: fără LLM, cu fișă",
      }),
      a("actor", "ref"),
      a("model", "text"),
      a("temperature", "number"),
      a("journal", "bool"),
      a("main", "bool", { doc: "agentul cu care pornește consola" }),
      a("type", "ref", { doc: "tipul lui 🧱: primește câmpurile lui" }),
    ],
  },
  {
    emoji: "📑",
    name: "fragment",
    runnable: true,
    open: true,
    doc: "un bloc cu nume: date și/sau pași; cu parametri 📥, o funcție",
    attrs: [a("fragment", "text"), a("source", "text"), a("type", "ref")],
  },
  {
    emoji: "📥",
    name: "param",
    runnable: false,
    open: false,
    doc: "un parametru al fragmentului (value: = valoarea implicită); datele = alte nume. Într-o schemă 🧱: un atribut (param:) sau lista (data:)",
    kinds: {
      param: ["value", "type", "required", "doc", "label", "call"],
      data: ["doc", "label"],
    },
    attrs: [
      a("param", "text"),
      a("value", "any"),
      a("data", "text", { values: ["text", "ref", "number", "bool", "any"] }),
      a("type", "text", {
        values: ["text", "number", "bool", "ref", "expr", "list", "any"],
      }),
      a("required", "bool"),
      a("doc", "text"),
      a("label", "text"),
      a("call", "bool", {
        doc: "într-o schemă de fațetă: parametrul vine la apel (➡️ @FATETA(reply: …)), nu se scrie pe fațetă",
      }),
    ],
  },
  {
    emoji: "🧱",
    name: "struct",
    runnable: false,
    open: false,
    doc: "o schemă: un tip de date (struct:, câmpurile sunt 📌), o fațetă (facet:), o operație (op:), o funcție (function:) sau zaruri (dice:)",
    kinds: {
      struct: [],
      facet: ["emoji", "name", "symbol", "strict", "text"],
      op: ["strict"],
      function: [],
      dice: ["roll", "param"],
    },
    attrs: [
      a("struct", "text"),
      a("facet", "text"),
      a("emoji", "text"),
      a("name", "text"),
      a("symbol", "text"),
      a("strict", "bool"),
      a("op", "text"),
      a("function", "text"),
      a("dice", "text"),
      a("roll", "text"),
      a("param", "text"),
      a("text", "text", {
        doc: "cum apare fațeta în prompt: „{role} Motorul: {engine}. {data}”",
      }),
    ],
  },
  {
    emoji: "🎯",
    name: "dice rule",
    runnable: false,
    open: false,
    doc: "o regulă a zarurilor, într-un 🧱(dice:): la fața on:, then: (+1d10, -1d10, reroll, keep)",
    attrs: [
      a("on", "any", { required: true }),
      a("then", "text", { values: ["+1d10", "-1d10", "reroll", "keep"] }),
      a("label", "text"),
    ],
  },
  {
    emoji: "🗂",
    name: "table",
    runnable: false,
    open: false,
    doc: "un tabel: rânduri 🔹 căutate după cheie (@TABEL::@CHEIE::@COLOANĂ)",
    attrs: [
      a("table", "text"),
      a("hide", "text", {
        doc: 'coloanele care nu intră în prompt (programul le citește): "signal" sau "signal, meaning"',
      }),
    ],
  },
  {
    emoji: "🔹",
    name: "row",
    runnable: false,
    open: true,
    doc: "un rând al tabelului; celelalte atribute sunt coloanele",
    attrs: [a("key", "any", { required: true })],
  },
  {
    emoji: "🔑",
    name: "keys",
    runnable: false,
    open: false,
    doc: "termenii de glosar ai părintelui (în date: [ @Termen ])",
    attrs: [
      a("keys", "text", {
        doc: "numele listei (implicit „Keys”): o listă cu alt nume se adaugă la cea moștenită, nu o înlocuiește",
      }),
    ],
  },
  {
    emoji: "📝",
    name: "note",
    runnable: false,
    open: true,
    doc: "text despre părinte; într-un 💬, instrucțiuni pentru LLM",
    names: [],
    attrs: [a("type", "text")],
  },
  {
    emoji: "📂",
    name: "content",
    runnable: false,
    open: true,
    doc: "text exact; într-un 💬, chiar cuvintele spuse",
    attrs: [a("content", "text")],
  },
  {
    emoji: "📌",
    name: "state",
    runnable: true,
    open: false,
    doc: "o variabilă a părintelui (sau a lui target:); în 🧱, un câmp",
    attrs: [
      a("set", "text", { required: true }),
      a("value", "any"),
      a("target", "ref"),
      a("type", "text", {
        values: ["text", "number", "bool", "ref", "list"],
        doc: "tipul valorii",
      }),
      a("add", "any"),
      a("remove", "any"),
      a("clear", "bool"),
    ],
  },
  {
    emoji: "⚓",
    name: "anchor",
    runnable: true,
    open: false,
    doc: "o regulă: rulează corpul la condiție sau eveniment; fără ele, un principiu",
    names: ["anchor", "event", "condition"],
    attrs: [
      a("condition", "expr"),
      a("event", "text"),
      a("anchor", "text"),
      a("listener", "ref"),
      a("once", "bool"),
      a("cooldown", "number"),
      a("chance", "number"),
    ],
  },
  {
    emoji: "🔁",
    name: "repeat",
    runnable: true,
    open: false,
    doc: "repetă pașii din corp: până când (until:) sau cât timp (while:) o condiție, cel mult max: ori",
    names: [],
    attrs: [
      a("until", "expr"),
      a("while", "expr"),
      a("max", "number", { required: true }),
    ],
  },
  {
    emoji: "🔀",
    name: "select",
    runnable: true,
    open: false,
    doc: "dintre ancorele din corp rulează doar prima care se potrivește",
    names: [],
    attrs: [
      a("on", "text", { values: ["INPUT"] }),
      a("best", "bool"),
      a("random", "bool"),
      a("fallthrough", "bool"),
    ],
  },
  {
    emoji: "🛰",
    name: "channel",
    runnable: false,
    open: false,
    doc: "un canal de evenimente; datele = agenții abonați",
    attrs: [a("listener", "text", { required: true })],
  },
  {
    emoji: "📡",
    name: "signal",
    runnable: true,
    open: true,
    doc: "emite un eveniment; celelalte atribute se citesc cu @EVENT::@CHEIE",
    attrs: [
      a("event", "text", { required: true }),
      a("listener", "ref"),
      a("max", "number"),
    ],
  },
  {
    emoji: "💬",
    name: "message",
    runnable: true,
    open: false,
    doc: "agentul vorbește: cu 📂 textul exact, fără 📂 generează cu LLM",
    names: [],
    attrs: [
      a("type", "text", { values: ["Note"] }),
      a("to", "ref"),
      a("from", "ref", {
        doc: "cine vorbește, într-o scenă (@USER, un agent)",
      }),
      a("format", "text", { values: ["verses", "song"] }),
      a("journal", "bool"),
    ],
  },
  {
    emoji: "🧬",
    name: "op",
    runnable: true,
    open: true,
    doc: "rulează o operație cu nume (RECALL, WRITE, CARVE sau una din ops/)",
    attrs: [a("op", "text", { required: true }), a("optional", "bool")],
  },
  {
    emoji: "🔗",
    name: "link",
    runnable: false,
    open: false,
    doc: 'o legătură; type: "Inheritance" moștenește un template',
    names: [],
    attrs: [a("type", "text", { values: ["Inheritance", "Uses", "Derived"] })],
  },
  // fațete: descriu, nu rulează; acceptă orice atribut
  {
    emoji: "🧩",
    facet: true,
    name: "stance",
    runnable: false,
    open: true,
    doc: "atitudine, trăsături",
    attrs: [a("stance", "text")],
  },
  {
    emoji: "🎭",
    facet: true,
    name: "tone",
    runnable: false,
    open: true,
    doc: "tonul unui mesaj",
    attrs: [a("intent", "text")],
  },
  {
    emoji: "☢",
    facet: true,
    name: "critical",
    runnable: false,
    open: true,
    doc: "ce e critic",
    attrs: [a("critical", "text")],
  },
  {
    emoji: "⚖",
    facet: true,
    name: "policy",
    runnable: false,
    open: true,
    doc: "politică, principiu",
    attrs: [a("intent", "text")],
  },
  {
    emoji: "🔓",
    facet: true,
    name: "asset",
    runnable: false,
    open: true,
    doc: "o resursă",
    attrs: [a("asset", "text"), a("type", "ref")],
  },
  {
    emoji: "🩺",
    facet: true,
    name: "status",
    runnable: false,
    open: true,
    doc: "proprietăți, stare descriptivă",
    names: [],
    attrs: [a("type", "text"), a("status", "text")],
  },
  {
    emoji: "🎵",
    facet: true,
    name: "music",
    runnable: false,
    open: true,
    doc: "un cântec",
    attrs: [a("part", "text")],
  },
];

/** Operațiile `🧬` care vin cu GenesisAI. */
export const OPS: readonly OpSpec[] = [
  {
    name: "RECALL",
    doc: "aduce o intrare (sau un câmp: @X::@C) în context; ori caută după cuvinte/sens. În fișa unui agent sau a unui model (fără ➡️): mereu în context",
    attrs: [
      a("target", "ref"),
      a("query", "any"),
      a("from", "ref"),
      a("limit", "number"),
      a("semantic", "bool"),
      a("label", "text", {
        doc: "scopul intrării aduse, în titlul ei din prompt: „Policy: Fundamental Laws”",
      }),
    ],
  },
  {
    name: "WRITE",
    doc: "notează ceva: o amintire (implicit) sau o notiță .md (in: @HABITAT)",
    attrs: [
      a("in", "ref"),
      a("direct", "bool"),
      a("text", "text"),
      a("group", "ref"),
    ],
  },
  {
    name: "CARVE",
    doc: "Protocolul Carver: triază un text în fragmente și ciorne",
    attrs: [a("from", "text"), a("event", "text"), a("listener", "ref")],
  },
];

/** Șabloanele de completare: cuvântul → comanda cu emoji-ul corect. */
export const SNIPPETS: readonly Snippet[] = [
  {
    words: ["chat", "say", "spune", "mesaj"],
    label: "💬 mesaj",
    body: '💬 {\n\t📝[ "$1" ]\n}',
    doc: "agentul răspunde (generat de LLM după instrucțiuni)",
  },
  {
    words: ["exact", "content", "continut"],
    label: "💬 text exact",
    body: '💬 {\n\t📂[ "$1" ]\n}',
    doc: "agentul spune exact textul",
  },
  {
    words: ["note", "bilet", "notita"],
    label: "💬 bilet",
    body: '💬(type: "Note", to: @$1) {\n\t📝[ "$2" ]\n}',
    doc: "un bilet către alt agent",
  },
  {
    words: ["write", "scrie", "noteaza"],
    label: "🧬 WRITE",
    body: '🧬(op: "WRITE"${1:, in: @HABITAT})',
    doc: "notează: amintire sau notiță .md",
  },
  {
    words: ["recall", "aminteste", "adu"],
    label: "🧬 RECALL",
    body: '🧬(op: "RECALL", target: @$1)',
    doc: "aduce o intrare în context",
  },
  {
    words: ["search", "cauta", "find"],
    label: "🧬 RECALL după sens",
    body: '🧬(op: "RECALL", query: @INPUT, semantic: true${1:, from: @$2})',
    doc: "caută după sens",
  },
  {
    words: ["op", "operatie"],
    label: "🧬 operație",
    body: '🧬(op: "$1")',
    doc: "o operație cu nume",
  },
  {
    words: ["set", "variabila", "stare"],
    label: "📌 variabilă",
    body: '📌(set: "$1", value: $2)',
    doc: "o variabilă",
  },
  {
    words: ["list", "lista"],
    label: "📌 listă",
    body: '📌(set: "$1", type: "list") [ $2 ]',
    doc: "o variabilă listă",
  },
  {
    words: ["add", "adauga"],
    label: "📌 adaugă în listă",
    body: '📌(set: "$1", add: $2)',
    doc: "adaugă în listă",
  },
  {
    words: ["emit", "event", "eveniment", "semnal"],
    label: "📡 eveniment",
    body: '📡(event: "$1"${2:, listener: @$3})',
    doc: "emite un eveniment",
  },
  {
    words: ["select", "on", "selectie"],
    label: "🔀 selecție",
    body: '🔀(on: "INPUT") {\n\t⚓️(condition: @INPUT ~ "$1") {\n\t\t$0\n\t}\n}',
    doc: "prima ramură care se potrivește",
  },
  {
    words: ["best", "potrivit"],
    label: "🔀 cea mai potrivită",
    body: '🔀(best: true) {\n\t⚓️(condition: @INPUT ≈ "$1") {\n\t\t$0\n\t}\n}',
    doc: "ramura cu cel mai bun scor ≈",
  },
  {
    words: ["anchor", "if", "when", "ancora", "daca"],
    label: "⚓️ ramură",
    body: "⚓️(condition: $1) {\n\t$0\n}",
    doc: "o ramură / regulă",
  },
  {
    words: ["agent"],
    label: "👤 agent",
    body: '👤(agent: "$1", id: @$2) {\n\t$0\n}',
    doc: "un agent",
  },
  {
    words: ["paper", "foaie"],
    label: "📄 foaie",
    body: '📄(paper: "$1", id: @$2) {\n\t$0\n}',
    doc: "o foaie (habitat sau namespace)",
  },
  {
    words: ["program"],
    label: "➡️ 📄 program",
    body: '➡️ 📄(paper: "$1", id: @$2) {\n\t$0\n}',
    doc: "un program: rulează când e chemat",
  },
  {
    words: ["call", "cheama", "run"],
    label: "➡️ @ apel",
    body: "➡️ @$1",
    doc: "rulează pașii unui program / fragment",
  },
  {
    words: ["fragment", "function", "functie"],
    label: "📑 fragment",
    body: '📑(fragment: "$1", id: @$2) {\n\t$0\n}',
    doc: "un fragment (cu 📥, o funcție)",
  },
  {
    words: ["param", "parametru"],
    label: "📥 parametru",
    body: '📥(param: "$1")',
    doc: "un parametru al fragmentului",
  },
  {
    words: ["concept"],
    label: "🧠 concept",
    body: '🧠(concept: "$1", id: @$2) {\n\t🔑[ @$3 ]\n\t📝[ "$4" ]\n}',
    doc: "un concept",
  },
  {
    words: ["struct", "type", "tip", "structura"],
    label: "🧱 tip de date",
    body: '🧱(struct: "$1", id: @$2) {\n\t📌(set: "$3", type: "${4|text,number,bool,ref,list|}")\n}',
    doc: "un tip de date",
  },
  {
    words: ["facet", "fateta", "schema"],
    label: "🧱 schemă de fațetă",
    body: '🧱(facet: "$1", emoji: "$2") {\n\t📝[ "$3" ]\n\t📥(param: "$4", type: "${5|text,number,bool,ref|}", doc: "$6")\n}',
    doc: "o fațetă nouă (sau o fațetă existentă cu reguli): atributele, valorile și sensul ei",
  },
  {
    words: ["dice", "zar", "zaruri"],
    label: "🧱 zaruri",
    body: '🧱(dice: "$1", roll: "${2:1d20}") {\n\t🎯(on: ${3:20}, then: "${4|keep,+1d10,-1d10,reroll|}", label: "$5")\n}',
    doc: "zarurile jocului: notația și regulile pe fețe; devine funcția nume() în expresii",
  },
  {
    words: ["op_schema", "operatie_schema"],
    label: "🧱 schemă de operație",
    body: '🧱(op: "$1") {\n\t📥(param: "$2", type: "${3|text,number,bool,ref,any|}", doc: "$4")\n}',
    doc: "atributele unei operații 🧬 proprii (ops/<nume>.ts)",
  },
  {
    words: ["table", "tabel"],
    label: "🗂️ tabel",
    body: '🗂️(table: "$1", id: @$2) {\n\t🔹(key: @$3)\n}',
    doc: "un tabel",
  },
  {
    words: ["row", "rand"],
    label: "🔹 rând",
    body: "🔹(key: @$1)",
    doc: "un rând de tabel",
  },
  {
    words: ["channel", "canal", "listener"],
    label: "🛰️ canal",
    body: '🛰️(listener: "$1", id: @$2) [ @$3 ]',
    doc: "un canal de evenimente",
  },
  {
    words: ["link", "legatura"],
    label: "🔗 legătură",
    body: '🔗(type: "$1") [ @$2 ]',
    doc: "o legătură",
  },
  {
    words: ["inherit", "extends", "mosteneste"],
    label: "🔗 moștenire",
    body: '🔗(type: "Inheritance") [ @$1 ]',
    doc: "moștenește un template",
  },
  {
    words: ["keys", "chei", "glosar"],
    label: "🔑 chei",
    body: "🔑[ @$1 ]",
    doc: "termenii de glosar",
  },
  {
    words: ["text", "descriere", "nota"],
    label: "📝 text",
    body: '📝[ "$1" ]',
    doc: "text / instrucțiuni",
  },
];

const BY_EMOJI = new Map(EMOJIS.map((e) => [e.emoji, e]));
const BY_OP = new Map(OPS.map((o) => [o.name, o]));

/** Descrierea unui emoji (fără variation selector), dacă e cunoscut. */
export function emojiSpec(emoji: string): EmojiSpec | undefined {
  return BY_EMOJI.get(emoji.replace(/\uFE0F/g, ""));
}

/** Descrierea unei operații `🧬`, dacă vine cu GenesisAI. */
export function opSpec(name: string): OpSpec | undefined {
  return BY_OP.get(name.toUpperCase());
}

/** Atributele valide ale unei comenzi (cu cele comune și, la 🧬, cele ale operației). */
export function attrsFor(emoji: string, op?: string): AttrSpec[] {
  const spec = emojiSpec(emoji);
  return uniqueAttrs([
    ...(spec?.attrs ?? []),
    ...COMMON_ATTRS,
    ...(op ? (opSpec(op)?.attrs ?? []) : []),
  ]);
}

/**
 * Atributele fără dubluri după nume: primul câștigă. Atributul propriu al unui emoji îl
 * ascunde pe cel comun (la `👤`, `template: "Nume"` e un fel, nu marcajul `template: true`).
 */
export function uniqueAttrs(attrs: readonly AttrSpec[]): AttrSpec[] {
  const seen = new Set<string>();
  return attrs.filter((a) => !seen.has(a.name) && seen.add(a.name));
}

/** Cheile de nume ale unei comenzi (Convenția Krakoan): felurile, `names`, sau primul atribut. */
export function nameKeys(spec: EmojiSpec): readonly string[] {
  if (spec.kinds) return Object.keys(spec.kinds);
  if (spec.names) return spec.names;
  return spec.attrs[0] ? [spec.attrs[0].name] : [];
}

/** Atributele comune care au sens pe orice fel al unei comenzi. */
export const COMMON_KIND_ATTRS: readonly string[] = [
  "id",
  "file",
  "template",
  "prompt",
];

/** Tabelul cheilor pentru docs/kn-dsl.md (§4), generat din `KEYS`. */
export function keysTable(): string {
  const rows = Object.entries(KEYS)
    .filter(([, k]) => k.aliases.length)
    .map(
      ([name, k]) =>
        `| \`${name}\` | ${k.aliases.map((x) => `\`${x}\``).join(", ")} | ${k.doc} |`,
    );
  const same = Object.entries(KEYS)
    .filter(([, k]) => !k.aliases.length)
    .map(([name]) => `\`${name}\``);
  return [
    "| Cheie | Alias în română | Ce înseamnă |",
    "| ----- | --------------- | ----------- |",
    ...rows,
    "",
    `Fără alias: ${same.join(", ")}.`,
  ].join("\n");
}

/** Un caracter greu de tastat, cu numele după care îl găsește completarea (`\nume`). */
export interface SymbolSpec {
  symbol: string;
  words: readonly string[];
  doc: string;
}

/**
 * Operatorii și emoji-urile limbajului, după nume (în engleză și în română): în editor,
 * `\approx` scrie `≈`, `\chat` scrie `💬`. Emoji-urile se scriu cu variation selector,
 * cum le afișează editorul.
 */
export const SYMBOLS: readonly SymbolSpec[] = [
  {
    symbol: "≈",
    words: ["approx", "aprox", "sens", "similar", "meaning"],
    doc: "după sens: clasificatorul judecă cât de mult e textul despre descriere",
  },
  {
    symbol: "~",
    words: ["match", "regex", "potrivire", "tilda"],
    doc: "se potrivește cu expresia regulată",
  },
  {
    symbol: "➡️",
    words: ["step", "pas", "arrow", "sageata", "run"],
    doc: "un pas: rulează (sau cheamă @X)",
  },
  {
    symbol: "📄",
    words: ["paper", "foaie", "program", "habitat"],
    doc: "o foaie: namespace, habitat sau program",
  },
  { symbol: "🧠", words: ["concept", "idee"], doc: "un concept" },
  {
    symbol: "👤",
    words: ["agent", "actor", "rol", "template"],
    doc: "un agent, un șablon sau un rol",
  },
  {
    symbol: "📑",
    words: ["fragment", "function", "functie"],
    doc: "un fragment / o funcție",
  },
  {
    symbol: "📥",
    words: ["param", "parametru"],
    doc: "un parametru al fragmentului",
  },
  {
    symbol: "🧱",
    words: ["struct", "tip", "structura", "schema", "facet", "fateta"],
    doc: "o schemă: tip de date, fațetă, operație, funcție, zaruri",
  },
  { symbol: "🗂️", words: ["table", "tabel"], doc: "un tabel" },
  {
    symbol: "🎯",
    words: ["rule", "regula", "target", "zar"],
    doc: "o regulă a zarurilor (într-un 🧱 dice:)",
  },
  { symbol: "🔹", words: ["row", "rand"], doc: "un rând de tabel" },
  {
    symbol: "🔑",
    words: ["keys", "chei", "glosar"],
    doc: "termenii de glosar",
  },
  {
    symbol: "📝",
    words: ["note", "nota", "text", "descriere"],
    doc: "text / instrucțiuni",
  },
  { symbol: "📂", words: ["content", "continut", "exact"], doc: "text exact" },
  {
    symbol: "📌",
    words: ["state", "set", "variabila", "stare"],
    doc: "o variabilă",
  },
  {
    symbol: "⚓️",
    words: ["anchor", "ancora", "when", "if", "daca", "regula"],
    doc: "o ancoră: regulă sau ramură",
  },
  { symbol: "🔀", words: ["select", "selectie", "switch"], doc: "o selecție" },
  {
    symbol: "🛰️",
    words: ["channel", "canal", "listener"],
    doc: "un canal de evenimente",
  },
  {
    symbol: "📡",
    words: ["signal", "semnal", "emit", "event", "eveniment"],
    doc: "emite un eveniment",
  },
  {
    symbol: "💬",
    words: ["chat", "message", "mesaj", "spune", "say"],
    doc: "un mesaj",
  },
  { symbol: "🧬", words: ["op", "operatie", "dna"], doc: "o operație" },
  { symbol: "🔗", words: ["link", "legatura", "inherit"], doc: "o legătură" },
  {
    symbol: "🧩",
    words: ["stance", "atitudine"],
    doc: "fațetă: atitudine, trăsături",
  },
  {
    symbol: "🎭",
    words: ["tone", "ton", "intent", "intentie"],
    doc: "fațetă: tonul unui mesaj",
  },
  { symbol: "☢️", words: ["critical", "critic"], doc: "fațetă: ce e critic" },
  {
    symbol: "⚖️",
    words: ["policy", "politica", "principiu"],
    doc: "fațetă: politică",
  },
  { symbol: "🔓", words: ["asset", "resursa"], doc: "fațetă: o resursă" },
  {
    symbol: "🩺",
    words: ["status", "proprietati"],
    doc: "fațetă: proprietăți, stare",
  },
  {
    symbol: "🎵",
    words: ["music", "muzica", "cantec"],
    doc: "fațetă: un cântec",
  },
];
