import Link from "next/link";
import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import {
  RefreshCw,
  PhoneCall,
  CalendarClock,
  FilePen,
  Clock,
  Moon,
  Ruler,
  Wrench,
  Wallet,
  FolderOpen,
  FileSignature,
  Truck,
  Sun,
} from "lucide-react";
import { db } from "@/db";
import { taches, leads as leadsTable, profiles, validationsChantier } from "@/db/schema";
import { cn } from "@/lib/utils";
import { formatDateCourte, formatEuros, rdvTypeLabel, tempsRelatif, todayParis } from "@/lib/format";
import { currentUserId } from "@/lib/current-user";
import { STAGE } from "@/lib/pipeline";
import { TodoList } from "./todo-list";
import { AgendaGoogle } from "./agenda-google";

export const dynamic = "force-dynamic";

type BLead = { id: string; nom: string; sousTitre: string };

export default async function AujourdhuiPage() {
  const userId = await currentUserId();

  if (!userId) {
    return (
      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-16 text-center text-sm text-muted-foreground">
        Connecte-toi pour accéder à ton espace de travail.
      </main>
    );
  }

  const [mesLeads, mesTaches, mesChantiers] = await Promise.all([
    db.query.leads.findMany({
      where: and(eq(leadsTable.assignedTo, userId), isNull(leadsTable.deletedAt)),
      with: { stage: true },
    }),
    db.query.taches.findMany({
      where: eq(taches.userId, userId),
      orderBy: [asc(taches.createdAt)],
      with: { lead: { columns: { id: true, nom: true } } },
    }),
    // Mes chantiers = clients signés dont je suis responsable OU poseur.
    db.query.leads.findMany({
      where: and(
        eq(leadsTable.statut, "gagnee"),
        isNull(leadsTable.deletedAt),
        or(
          eq(leadsTable.assignedTo, userId),
          eq(leadsTable.poseAssignedTo, userId),
        ),
      ),
      with: { stage: true },
    }),
  ]);

  const today = todayParis();
  const now = new Date().getTime();
  const H = 3600 * 1000;

  const b: Record<string, BLead[]> = {
    rdv: [],
    reprogrammer: [],
    relance: [],
    rappel: [],
    devisEnvoyer: [],
    devisSansReponse: [],
    sommeil: [],
  };

  // Un lead n'est rangé que dans UNE file (la plus urgente).
  for (const l of mesLeads) {
    if (l.statut !== "en_cours") continue;
    const stage = l.stage?.nom ?? "";
    const code = l.stage?.code ?? "";
    const ageH = (now - new Date(l.updatedAt).getTime()) / H;
    const rdvDuJour = l.rdvDate === today && l.rdvStatut !== "honore";

    if (rdvDuJour && l.rdvStatut !== "a_reprogrammer") {
      b.rdv.push({
        id: l.id,
        nom: l.nom,
        sousTitre: `RDV aujourd'hui${l.rdvHeure ? ` à ${l.rdvHeure}` : ""}${l.rdvType ? ` · ${rdvTypeLabel(l.rdvType)}` : ""}`,
      });
    } else if (l.rdvStatut === "a_reprogrammer" || code === STAGE.RDV_TEL_A_REPROGRAMMER) {
      // Appel manqué : à rappeler pour fixer un nouveau créneau (pas un RDV du jour).
      b.reprogrammer.push({ id: l.id, nom: l.nom, sousTitre: "Proposer un nouveau créneau" });
    } else if (l.nextRelanceDate && l.nextRelanceDate <= today) {
      b.relance.push({
        id: l.id,
        nom: l.nom,
        sousTitre: `Relance prévue le ${formatDateCourte(l.nextRelanceDate)}${
          l.relanceCount ? ` · déjà ${l.relanceCount}×` : ""
        }`,
      });
    } else if (code === STAGE.RAPPELER || code === STAGE.PAS_DE_REPONSE) {
      b.rappel.push({
        id: l.id,
        nom: l.nom,
        sousTitre: `${stage} · vu ${tempsRelatif(l.updatedAt)}`,
      });
    } else if (code === STAGE.DEVIS_A_ENVOYER) {
      b.devisEnvoyer.push({
        id: l.id,
        nom: l.nom,
        sousTitre: `Devis à rédiger${l.codePostal ? ` · ${l.codePostal}` : ""}`,
      });
    } else if (code === STAGE.DEVIS_ENVOYE && ageH > 72) {
      b.devisSansReponse.push({
        id: l.id,
        nom: l.nom,
        sousTitre: `Sans réponse depuis ${Math.floor(ageH / 24)} j`,
      });
    } else if (code === STAGE.PROJET_A_VENIR) {
      // Projet plus tard : remonte uniquement via sa date de relance (pas « en sommeil »).
    } else if (
      ageH > 48 &&
      !(l.rdvDate && l.rdvDate >= today) &&
      !(l.nextRelanceDate && l.nextRelanceDate > today)
    ) {
      b.sommeil.push({
        id: l.id,
        nom: l.nom,
        sousTitre: `Sans activité depuis ${Math.max(2, Math.floor(ageH / 24))} j${
          stage ? ` · ${stage}` : ""
        }`,
      });
    }
  }

  const SECTIONS = [
    { key: "rdv", titre: "RDV du jour", Icon: CalendarClock, accent: "text-blue-700", list: b.rdv },
    { key: "reprogrammer", titre: "RDV à reprogrammer", Icon: CalendarClock, accent: "text-amber-700", list: b.reprogrammer },
    { key: "relance", titre: "Relances du jour", Icon: RefreshCw, accent: "text-orange-600", list: b.relance },
    { key: "rappel", titre: "Rappels", Icon: PhoneCall, accent: "text-primary", list: b.rappel },
    { key: "devisEnvoyer", titre: "Devis à envoyer", Icon: FilePen, accent: "text-foreground", list: b.devisEnvoyer },
    { key: "devisSansReponse", titre: "Devis sans réponse (+3 j)", Icon: Clock, accent: "text-foreground", list: b.devisSansReponse },
    { key: "sommeil", titre: "Leads en sommeil (+48 h)", Icon: Moon, accent: "text-muted-foreground", list: b.sommeil },
  ];

  // --- Files CHANTIER (clients signés attribués à moi) ---
  const ch: Record<string, BLead[]> = {
    schema: [],
    acompte: [],
    metre: [],
    livraison: [],
    pose: [],
    encaisser: [],
    dossier: [],
  };
  // Schéma de production : dernière demande de chaque chantier.
  const idsChantiers = mesChantiers.map((l) => l.id);
  const validations = idsChantiers.length
    ? await db
        .select({
          leadId: validationsChantier.leadId,
          statut: validationsChantier.statut,
          docageStatut: validationsChantier.docageStatut,
        })
        .from(validationsChantier)
        .where(inArray(validationsChantier.leadId, idsChantiers))
        .orderBy(desc(validationsChantier.demandeeAt))
    : [];
  const derniereValidation = new Map<string, (typeof validations)[number]>();
  for (const v of validations) if (!derniereValidation.has(v.leadId) && v.statut !== "annulee") derniereValidation.set(v.leadId, v);
  const [profil] = await db.select({ nom: profiles.nom }).from(profiles).where(eq(profiles.id, userId)).limit(1);
  for (const l of mesChantiers) {
    const code = l.stage?.code ?? "";
    // Base = TTC uniquement (le HT sous-estimait le reste dû).
    const ttc = l.montantTtc ? Number(l.montantTtc) : null;
    const enc = Number(l.acompteEncaisse ?? 0) + Number(l.paiementEspece ?? 0);
    const reste = ttc == null ? null : Math.max(0, ttc - enc);
    const pose = l.datePoseReelle;

    const v = derniereValidation.get(l.id);
    if (v?.statut === "validee") ch.schema.push({ id: l.id, nom: l.nom, sousTitre: "Schéma validé par le client : à vérifier" });
    else if (v?.statut === "approuvee" && v.docageStatut !== "en_cours")
      ch.schema.push({ id: l.id, nom: l.nom, sousTitre: "Schéma vérifié : à envoyer en signature" });
    if (ttc != null && enc <= 0 && code !== STAGE.ANNULEE)
      ch.acompte.push({ id: l.id, nom: l.nom, sousTitre: `Acompte à encaisser · ${formatEuros(ttc)} TTC signés` });
    if (l.dateLivraisonPrevue && !l.dateLivraisonReelle && l.dateLivraisonPrevue <= today)
      ch.livraison.push({
        id: l.id,
        nom: l.nom,
        sousTitre: l.dateLivraisonPrevue === today ? "Livraison prévue aujourd'hui" : `Livraison prévue le ${formatDateCourte(l.dateLivraisonPrevue)} : reçue ?`,
      });

    if (code === STAGE.A_METRER) {
      ch.metre.push({
        id: l.id,
        nom: l.nom,
        sousTitre: l.dateMetre
          ? l.dateMetre === today
            ? "Visite de métré aujourd'hui"
            : `Visite de métré le ${formatDateCourte(l.dateMetre)}`
          : "Métré à planifier",
      });
    } else if (l.datePosePrevue && !pose) {
      const jour = l.datePosePrevue === today;
      ch.pose.push({
        id: l.id,
        nom: l.nom,
        sousTitre: jour
          ? "Pose aujourd'hui"
          : `Pose prévue le ${formatDateCourte(l.datePosePrevue)}`,
      });
    } else if (pose && reste == null) {
      ch.encaisser.push({
        id: l.id,
        nom: l.nom,
        sousTitre: "TTC inconnu — marque le devis signé",
      });
    } else if (pose && reste != null && reste > 0) {
      ch.encaisser.push({
        id: l.id,
        nom: l.nom,
        sousTitre: `Solde à encaisser : ${formatEuros(reste)}`,
      });
    } else if (
      pose &&
      (!l.factureSoldeClient || !l.factureSoldePoseur || !l.dossierDateEnvoi)
    ) {
      ch.dossier.push({
        id: l.id,
        nom: l.nom,
        sousTitre: "Dossier à compléter (factures / envoi)",
      });
    }
  }

  const CHANTIERS = [
    { key: "schema", titre: "Schémas de production", Icon: FileSignature, accent: "text-blue-700", list: ch.schema },
    { key: "acompte", titre: "Acomptes à encaisser", Icon: Wallet, accent: "text-amber-700", list: ch.acompte },
    { key: "metre", titre: "Métrés", Icon: Ruler, accent: "text-violet-700", list: ch.metre },
    { key: "livraison", titre: "Livraisons", Icon: Truck, accent: "text-sky-700", list: ch.livraison },
    { key: "pose", titre: "Poses planifiées", Icon: Wrench, accent: "text-teal-700", list: ch.pose },
    { key: "encaisser", titre: "Soldes à encaisser", Icon: Wallet, accent: "text-orange-700", list: ch.encaisser },
    { key: "dossier", titre: "Dossiers à compléter", Icon: FolderOpen, accent: "text-foreground", list: ch.dossier },
  ];

  const totalActions =
    SECTIONS.reduce((a, s) => a + s.list.length, 0) +
    CHANTIERS.reduce((a, s) => a + s.list.length, 0);

  const leadOptions = mesLeads
    .filter((l) => l.statut === "en_cours")
    .map((l) => ({ id: l.id, nom: l.nom }))
    .sort((a, b2) => a.nom.localeCompare(b2.nom));

  const jour = new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris" });
  const prenom = (profil?.nom ?? "").split(/\s+/).filter((m) => !/^adv$/i.test(m))[0] ?? "";
  const prenomAffiche = prenom ? prenom.charAt(0).toUpperCase() + prenom.slice(1).toLowerCase() : "";

  const file = (s: { key: string; titre: string; Icon: typeof Sun; accent: string; list: BLead[] }) =>
    s.list.length === 0 ? null : (
      <section key={s.key} className="rounded-xl border border-border bg-white p-4">
        <h2 className={cn("text-eyebrow mb-2 flex items-center gap-1.5", s.accent)}>
          <s.Icon className="size-3.5" /> {s.titre} · {s.list.length}
        </h2>
        <ul className="divide-y divide-border">
          {s.list.map((bl) => (
            <li key={bl.id}>
              <Link
                href={`/leads/${bl.id}`}
                className="-mx-2 flex items-center justify-between gap-3 rounded px-2 py-2 transition-colors hover:bg-primary/[0.06]"
              >
                <span className="font-medium text-foreground">{bl.nom}</span>
                <span className="text-right text-xs text-muted-foreground">{bl.sousTitre}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    );

  return (
    <main className="mx-auto w-full max-w-[1400px] flex-1 space-y-5 px-4 py-6 pb-28 sm:px-6">
      <div className="flex items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-xl bg-brand text-brand-foreground">
          <Sun className="size-5" />
        </span>
        <div>
          <h1 className="text-display text-2xl">
            Aujourd&apos;hui{prenomAffiche ? <span className="text-muted-foreground"> · bonjour {prenomAffiche}</span> : null}
          </h1>
          <p className="text-sm text-muted-foreground first-letter:uppercase">
            {jour} ·{" "}
            {totalActions > 0
              ? `${totalActions} action${totalActions > 1 ? "s" : ""} à traiter`
              : "aucune action en attente"}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-5">
        {/* À FAIRE */}
        <div className="space-y-4 lg:col-span-3">
          <h2 className="text-eyebrow flex items-center gap-2 px-1 text-primary">
            <span className="rounded-md bg-primary/10 px-2 py-0.5">Prospects</span>
          </h2>
          {mesLeads.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border bg-muted/30 px-4 py-6 text-center text-sm text-muted-foreground">
              Aucun prospect ne t&apos;est attribué pour l&apos;instant.
            </p>
          ) : SECTIONS.some((x) => x.list.length) ? (
            SECTIONS.map(file)
          ) : (
            <p className="px-1 text-sm text-muted-foreground">Rien à faire côté prospects.</p>
          )}

          <h2 className="text-eyebrow flex items-center gap-2 px-1 pt-2 text-primary">
            <span className="rounded-md bg-primary/10 px-2 py-0.5">Clients</span>
          </h2>
          {CHANTIERS.some((x) => x.list.length) ? (
            CHANTIERS.map(file)
          ) : (
            <p className="px-1 text-sm text-muted-foreground">Rien à faire côté chantiers.</p>
          )}
        </div>

        {/* AGENDA + TÂCHES */}
        <div className="space-y-4 lg:sticky lg:top-4 lg:col-span-2">
          <section className="rounded-xl border border-border bg-white p-4">
            <AgendaGoogle />
          </section>
          <section className="rounded-xl border border-border bg-white p-4">
            <h2 className="text-eyebrow mb-3 text-muted-foreground">Mes tâches</h2>
            <TodoList taches={mesTaches} leadOptions={leadOptions} />
          </section>
        </div>
      </div>
    </main>
  );
}
