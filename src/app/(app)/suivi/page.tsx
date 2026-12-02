import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { AlarmClock, FilePen, Hourglass, Send, Wallet, Banknote, Phone } from "lucide-react";
import { db } from "@/db";
import { profiles } from "@/db/schema";
import { cn } from "@/lib/utils";
import { currentProfile } from "@/lib/current-user";
import { formatDateCourte, formatEuros, formatTelephone, telHref, tempsRelatif } from "@/lib/format";
import {
  SEUIL_CLOTURE_J,
  SEUIL_RELANCE_J,
  getSuivi,
  type CarteSuivi,
  type ColonneSuivi,
} from "@/lib/suivi-commercial";
import { RelanceButton } from "./relance-button";

export const dynamic = "force-dynamic";

const COLONNES: {
  key: ColonneSuivi;
  titre: string;
  aide: string;
  Icon: typeof Send;
  accent: string;
  relance?: string;
}[] = [
  { key: "devis_a_envoyer", titre: "Devis à envoyer", aide: "À rédiger et envoyer", Icon: FilePen, accent: "text-cyan-700" },
  { key: "envoye_recent", titre: `Envoyés < ${SEUIL_RELANCE_J} j`, aide: "En attente de réponse", Icon: Send, accent: "text-blue-700", relance: "Relance devis" },
  { key: "relance_14", titre: `Envoyés ${SEUIL_RELANCE_J}–${SEUIL_CLOTURE_J} j`, aide: "À relancer", Icon: AlarmClock, accent: "text-orange-600", relance: "Relance devis (+14 j)" },
  { key: "relance_30", titre: `Envoyés > ${SEUIL_CLOTURE_J} j`, aide: "Dernière relance ou clôturer", Icon: Hourglass, accent: "text-red-700", relance: "Relance devis (+30 j)" },
  { key: "acompte", titre: "Acompte non reçu", aide: "Signés, rien encaissé", Icon: Wallet, accent: "text-amber-700", relance: "Relance acompte" },
  { key: "solde", titre: "Solde à encaisser", aide: "Posés, reste à payer", Icon: Banknote, accent: "text-emerald-700", relance: "Relance solde" },
];

function Carte({ c, relance, encaissement }: { c: CarteSuivi; relance?: string; encaissement: boolean }) {
  const reste = c.montantTtc != null ? c.montantTtc - c.encaisse : null;
  return (
    <li className={cn("rounded-lg border bg-card p-3 text-sm shadow-xs", c.aJour ? "border-border opacity-70" : "border-border")}>
      <div className="flex items-start justify-between gap-2">
        <Link href={`/leads/${c.id}`} className="min-w-0 font-semibold hover:underline">
          {c.nom}
        </Link>
        <span className="shrink-0 font-semibold tabular-nums">
          {encaissement ? formatEuros(reste) : c.montantTtc != null ? formatEuros(c.montantTtc) : c.montantHt != null ? `${formatEuros(c.montantHt)} HT` : "—"}
        </span>
      </div>
      <p className="mt-0.5 text-xs text-muted-foreground">
        {c.jours != null ? `Depuis ${c.jours} j` : ""}
        {c.adv ? ` · ${c.adv}` : ""}
        {encaissement && c.encaisse > 0 ? ` · encaissé ${formatEuros(c.encaisse)}` : ""}
      </p>
      <p className={cn("mt-1 text-xs", c.aJour ? "text-emerald-700" : "text-muted-foreground")}>
        {c.dernierContact ? `Dernier contact il y a ${tempsRelatif(c.dernierContact)}` : "Aucune relance"}
        {c.relanceCount ? ` · ${c.relanceCount}×` : ""}
        {c.prochaineRelance ? ` · prochaine le ${formatDateCourte(c.prochaineRelance)}` : ""}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {c.telephone ? (
          <a
            href={telHref(c.telephone)}
            className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-semibold hover:bg-muted"
          >
            <Phone className="size-3.5" /> {formatTelephone(c.telephone)}
          </a>
        ) : null}
        {relance ? <RelanceButton leadId={c.id} label={relance} /> : null}
      </div>
    </li>
  );
}

export default async function SuiviPage({ searchParams }: { searchParams: Promise<{ adv?: string }> }) {
  const sp = await searchParams;
  const moi = await currentProfile();
  if (!moi) return null;
  const admin = moi.role === "admin";
  // Par défaut : MES dossiers. L'admin peut voir toute l'équipe ou un ADV.
  const choix = sp.adv ?? (admin ? "all" : moi.id);
  const userId = choix === "all" ? null : admin ? choix : moi.id;
  const [cols, membres] = await Promise.all([
    getSuivi({ userId }),
    db.select({ id: profiles.id, nom: profiles.nom, email: profiles.email }).from(profiles).where(eq(profiles.actif, true)).orderBy(asc(profiles.nom)),
  ]);

  const total = (k: ColonneSuivi) =>
    cols[k].reduce((a, c) => a + (k === "acompte" || k === "solde" ? (c.montantTtc ?? 0) - c.encaisse : (c.montantTtc ?? c.montantHt ?? 0)), 0);
  const urgents = [...cols.relance_14, ...cols.relance_30, ...cols.acompte].filter((c) => !c.aJour).length;

  return (
    <main className="mx-auto w-full max-w-[1600px] flex-1 space-y-4 px-4 py-6 pb-28 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-display text-2xl">Suivi commercial</h1>
          <p className="text-sm text-muted-foreground">
            Tout ce qui a été envoyé au client et attend une réponse.{" "}
            {urgents ? <b className="text-red-700">{urgents} dossier{urgents > 1 ? "s" : ""} à relancer.</b> : "Tout est à jour."}
            {" "}Une carte grisée a été relancée il y a moins de 7 jours ou a une relance programmée.
          </p>
        </div>
        {admin ? (
          <nav className="flex flex-wrap gap-1 text-sm">
            {[{ id: "all", nom: "Toute l'équipe" }, ...membres.map((m) => ({ id: m.id, nom: m.nom || m.email || "—" }))].map((m) => (
              <Link
                key={m.id}
                href={`/suivi?adv=${m.id}`}
                className={cn(
                  "rounded-full border px-3 py-1",
                  choix === m.id ? "border-brand bg-brand text-brand-foreground" : "border-border hover:bg-muted",
                )}
              >
                {m.nom}
              </Link>
            ))}
          </nav>
        ) : null}
      </div>

      <div className="flex gap-3 overflow-x-auto pb-2">
        {COLONNES.map((col) => (
          <section key={col.key} className="flex w-72 shrink-0 flex-col rounded-xl border border-border bg-muted/40">
            <header className="border-b border-border px-3 py-2">
              <p className={cn("flex items-center gap-1.5 font-semibold", col.accent)}>
                <col.Icon className="size-4" /> {col.titre}
                <span className="ml-auto rounded-full bg-background px-2 text-xs text-foreground">{cols[col.key].length}</span>
              </p>
              <p className="text-xs text-muted-foreground">
                {col.aide} · {formatEuros(total(col.key))}
                {col.key === "acompte" || col.key === "solde" ? " à encaisser" : ""}
              </p>
            </header>
            <ul className="flex max-h-[70vh] flex-col gap-2 overflow-y-auto p-2">
              {cols[col.key].length === 0 ? (
                <li className="px-1 py-4 text-center text-xs text-muted-foreground">Rien ici</li>
              ) : (
                cols[col.key].map((c) => (
                  <Carte key={c.id} c={c} relance={col.relance} encaissement={col.key === "acompte" || col.key === "solde"} />
                ))
              )}
            </ul>
          </section>
        ))}
      </div>
    </main>
  );
}
