// 🧬(op: "CARVE"): Protocolul Carver ca operație, pe care un program KN o cheamă peste
// fișiere. Pașii vin din protocolul vechi al vault-ului (Scanner → Carver → Cerebro → Weaver):
//   1. Scanner și Reaper: trierea pe rânduri, ca /card (balastul pleacă);
//   2. Carver: rândurile despre același subiect, din toate fișierele, devin un fragment;
//   3. Cerebro: fiecare fragment pleacă la lentile ca eveniment (`event`, pe `listener`),
//      cu @EVENT::@SUBIECT, @EVENT::@TIP și @EVENT::@TEXT; lentilele răspund cu bilete;
//   4. Weaver: ciorna din drafts/, cu biletele ca 📝(type: "Cerebro · Lentilă"), și
//      raportul drafts/_triaj.md. Fișierele sursă nu se schimbă.
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { DryRunProvider } from "./llm.ts";
import type { OpHandler } from "./runtime.ts";
import { markdownFiles, triage } from "./triage.ts";

/** Evenimentul implicit pentru lentile. */
export const CARVE_EVENT = "FRAGMENT";

export const carve: OpHandler = async (ctx, args) => {
  const ws = ctx.workspace;
  const from = String(args.from ?? "").trim();
  if (!from) {
    ctx.say(
      "Carver: nu știu ce să tai. Dă-i un fișier sau un dosar: /run <protocol> <cale>.",
    );
    return "failure";
  }
  const path = resolve(ws.root, from);
  if (!existsSync(path)) {
    ctx.say(`Carver: nu există ${from}.`);
    return "failure";
  }
  const files = statSync(path).isDirectory()
    ? await markdownFiles(path)
    : [path];
  if (!files.length) {
    ctx.say(`Carver: niciun fișier .md în ${from}.`);
    return "failure";
  }
  // /dry: nu cheamă LLM-ul și nu scrie nimic
  if (ctx.llm instanceof DryRunProvider) {
    ctx.log(`✂ simulare: ${files.length} fișiere, nimic tăiat`);
    return "success";
  }

  const event = String(args.event ?? CARVE_EVENT);
  const listener =
    args.listener === undefined ? undefined : String(args.listener);
  // lentilele răspund pe rând: biletele unui fragment nu se amestecă cu ale altuia
  let queue: Promise<unknown> = Promise.resolve();
  const lenses =
    listener &&
    ((subject: { name: string; kind: string }, text: string) => {
      const next = queue.then(() =>
        ctx.ask(event, listener, {
          subiect: subject.name,
          tip: subject.kind,
          text,
        }),
      );
      queue = next.catch(() => {});
      return next.then((notes) =>
        notes
          .filter((n) => n.text.trim())
          .map((n) => ({ lens: n.from, text: n.text })),
      );
    });

  const {
    files: triaged,
    drafts,
    mentioned,
    report,
  } = await triage(ws, files, ctx.llm, ctx.model, {
    ...(lenses && { lenses }),
    progress: (e) => {
      if (e.step === "triage")
        ctx.log(
          `✂ ${e.result.file}: ${e.result.error ? `⚠ ${e.result.error}` : `${e.result.kept}/${e.result.total} rânduri, ${e.result.items.length} subiecte`}`,
        );
      else
        ctx.log(
          `✂ ${e.result.subject.name}: ${
            e.result.error
              ? `⚠ ${e.result.error}`
              : e.result.file
                ? ws.rel(e.result.file)
                : "nimic nou"
          }`,
        );
    },
  });

  const written = drafts.filter((d) => d.file);
  const complements = written.filter((d) => d.existing).length;
  const failed = drafts.filter((d) => d.error);
  const total = triaged.reduce((n, f) => n + f.total, 0);
  const kept = triaged.reduce((n, f) => n + f.kept, 0);
  ctx.say(
    [
      `Carver: ${written.length} ciorne din ${triaged.length} ${triaged.length === 1 ? "fișier" : "fișiere"} (${complements} completări), păstrate ${kept} din ${total} rânduri.`,
      ...(listener
        ? [`Fiecare ciornă are biletele lentilelor (${event}).`]
        : []),
      ...(mentioned.length
        ? [
            `Pomenite o singură dată, fără ciornă: ${mentioned.map((m) => m.name).join(", ")}.`,
          ]
        : []),
      ...(failed.length
        ? [`N-au ieșit: ${failed.map((d) => d.subject.name).join(", ")}.`]
        : []),
      `Raportul: ${ws.rel(report)}. Completările intră cu /card merge drafts.`,
    ].join("\n"),
  );
  return failed.length && !written.length ? "failure" : "success";
};
