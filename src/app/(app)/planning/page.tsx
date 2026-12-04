import Link from "next/link";
import { and, eq, isNull, ne, or, sql } from "drizzle-orm";
import { CalendarDays, Ruler, Truck, Wrench } from "lucide-react";
import { db } from "@/db";
import { leads } from "@/db/schema";
import { cn } from "@/lib/utils";
import { currentProfile } from "@/lib/current-user";
import { todayParis } from "@/lib/format";

export const dynamic = "force-dynamic";

// Planning des chantiers (partie CLIENTS) : métrés, livraisons et poses PRÉVUS
// et pas encore réalisés, rangés par jour. En retard = date passée sans
// réalisation. Par défaut toute l'équipe ; « Mes chantiers » = responsable ou métreur.

type Evt = {
  date: string;
  type: "metre" | "livraison" | "pose";
  leadId: string;
  nom: string;
  lieu: string;
  poseur: string | null;
};

const TYPE = {
  metre: { label: "Métré", Icon: Ruler, cls: "bg-violet-100 text-violet-800" },
  livraison: { label: "Livraison", Icon: Truck, cls: "bg-sky-100 text-sky-800" },
  pose: { label: "Pose", Icon: Wrench, cls: "bg-teal-100 text-teal-800" },
} as const;

const jourFr = (ymd: string) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

export default async function PlanningChantiersPage({ searchParams }: { searchParams: Promise<{ moi?: string }> }) {
  const sp = await searchParams;
  const moi = await currentProfile();
  const mien = sp.moi === "1" && moi;
  const today = todayParis();

  const rows = await db.query.leads.findMany({
    where: and(
      isNull(leads.deletedAt),
      ne(leads.statut, "perdue"),
      or(
        sql`${leads.dateMetre} is not null`,
        sql`${leads.dateLivraisonPrevue} is not null and ${leads.dateLivraisonReelle} is null`,
        sql`${leads.datePosePrevue} is not null and ${leads.datePoseReelle} is null`,
      ),
      mien ? or(eq(leads.assignedTo, moi.id), eq(leads.poseAssignedTo, moi.id)) : undefined,
    ),
    with: { stage: true, poseur: true },
  });

  const evts: Evt[] = [];
  for (const l of rows) {
    const base = {
      leadId: l.id,
      nom: l.nom,
      lieu: [l.codePostal, l.ville].filter(Boolean).join(" "),
      poseur: l.poseur?.nom ?? l.equipePose ?? null,
    };
    // Métré : seulement tant que la fiche est à l'étape « À métrer » (sinon réalisé).
    if (l.dateMetre && l.stage?.code === "a_metrer") evts.push({ ...base, date: l.dateMetre, type: "metre" });
    if (l.dateLivraisonPrevue && !l.dateLivraisonReelle) evts.push({ ...base, date: l.dateLivraisonPrevue, type: "livraison" });
    if (l.datePosePrevue && !l.datePoseReelle) evts.push({ ...base, date: l.datePosePrevue, type: "pose" });
  }
  evts.sort((a, b) => a.date.localeCompare(b.date) || a.type.localeCompare(b.type));

  const retard = evts.filter((e) => e.date < today);
  const avenir = evts.filter((e) => e.date >= today);
  const jours = new Map<string, Evt[]>();
  for (const e of avenir) jours.set(e.date, [...(jours.get(e.date) ?? []), e]);

  const ligne = (e: Evt, i: number) => {
    const t = TYPE[e.type];
    return (
      <li key={`${e.leadId}-${e.type}-${i}`}>
        <Link
          href={`/leads/${e.leadId}#chantier`}
          className="-mx-2 flex items-center gap-3 rounded px-2 py-2 transition-colors hover:bg-primary/[0.06]"
        >
          <span className={cn("inline-flex w-24 shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold", t.cls)}>
            <t.Icon className="size-3.5" /> {t.label}
          </span>
          <span className="min-w-0 flex-1 truncate font-medium text-foreground">{e.nom}</span>
          <span className="hidden text-xs text-muted-foreground sm:inline">{e.lieu}</span>
          {e.type === "pose" ? (
            <span className="w-32 truncate text-right text-xs text-muted-foreground">{e.poseur ?? "poseur ?"}</span>
          ) : (
            <span className="w-32" />
          )}
        </Link>
      </li>
    );
  };

  return (
    <main className="mx-auto w-full max-w-4xl flex-1 space-y-5 px-6 py-6 pb-28">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-xl bg-brand text-brand-foreground">
            <CalendarDays className="size-5" />
          </span>
          <div>
            <h1 className="text-display text-2xl">Planning des chantiers</h1>
            <p className="text-sm text-muted-foreground">Métrés, livraisons et poses prévus, pas encore réalisés.</p>
          </div>
        </div>
        <nav className="flex gap-1 text-sm">
          {[
            { href: "/planning", label: "Toute l'équipe", actif: !mien },
            { href: "/planning?moi=1", label: "Mes chantiers", actif: !!mien },
          ].map((o) => (
            <Link
              key={o.href}
              href={o.href}
              className={cn(
                "rounded-full border px-3 py-1",
                o.actif ? "border-brand bg-brand text-brand-foreground" : "border-border hover:bg-muted",
              )}
            >
              {o.label}
            </Link>
          ))}
        </nav>
      </div>

      {retard.length ? (
        <section className="rounded-xl border border-red-200 bg-red-50/60 p-4">
          <h2 className="text-eyebrow mb-1 text-red-800">En retard · {retard.length}</h2>
          <p className="mb-2 text-xs text-red-800/80">Date passée sans réalisation : faites avancer la fiche ou corrigez la date.</p>
          <ul className="divide-y divide-red-200/70">{retard.map(ligne)}</ul>
        </section>
      ) : null}

      {jours.size === 0 ? (
        <p className="rounded-xl border border-dashed border-border bg-muted/30 px-4 py-8 text-center text-sm text-muted-foreground">
          Rien de planifié pour l&apos;instant.
        </p>
      ) : (
        [...jours.entries()].map(([date, liste]) => (
          <section key={date} className={cn("rounded-xl border bg-white p-4", date === today ? "border-primary" : "border-border")}>
            <h2 className={cn("text-eyebrow mb-1 first-letter:uppercase", date === today ? "text-primary" : "text-muted-foreground")}>
              {date === today ? "Aujourd'hui · " : ""}
              {jourFr(date)}
            </h2>
            <ul className="divide-y divide-border">{liste.map(ligne)}</ul>
          </section>
        ))
      )}
    </main>
  );
}
