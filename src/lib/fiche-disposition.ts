// Disposition de la fiche /leads/[id] selon l'étape — UNE fonction décide de
// l'ordre des blocs, de ceux qui sont ouverts et de la carte « À faire
// maintenant ». Pure (aucun accès DB) : la page lui passe un instantané.
// Décisions UX du 04/12/2026 : blocs repliés (pas d'onglets) ; client signé =
// espace client / schéma en tête, plus de commentaires ; prospect = fil +
// actions de prospection + devis.

import { STAGE } from "./pipeline";

export type CleBloc =
  | "devis"
  | "coordonnees"
  | "meta"
  | "produit"
  | "documents"
  | "emails"
  | "origine"
  | "espace"
  | "chantier"
  | "metre"
  | "factures"
  | "paiements"
  | "dossier"
  | "garanties";

export type Ton = "urgent" | "normal" | "attente" | "ok";

export type AFaire = {
  titre: string;
  detail?: string;
  /** Ancre d'un bloc de la fiche (#…) ou lien tel:. */
  href?: string;
  action?: string;
  ton: Ton;
};

export type EtatFiche = {
  isClient: boolean;
  statut: string; // en_cours | gagnee | perdue
  stageCode: string | null;
  today: string; // YYYY-MM-DD Paris
  nom: string;
  telHref: string | null;
  nbAppels: number;
  relance: string | null; // YYYY-MM-DD
  rdv: { date: string | null; heure: string | null; type: string | null };
  devis: { nb: number; envoyeLe: Date | null; accepte: boolean; choixRequis: boolean };
  ttc: number | null;
  encaisse: number;
  metreSaisi: boolean;
  validation: { statut: string; docageStatut: string | null } | null;
  docageActif: boolean;
  /** Lead du formulaire du site : sa demande détaillée passe en tête. */
  demandeSite: boolean;
  fabricantDepose: boolean;
  dates: {
    metre: string | null;
    livraisonPrevue: string | null;
    livraisonReelle: string | null;
    posePrevue: string | null;
    poseReelle: string | null;
  };
};

export type Disposition = {
  /** Blocs mis en avant dans la colonne de travail (ouverts). */
  priorite: CleBloc[];
  /** Colonne contexte, dans l'ordre. */
  contexte: CleBloc[];
  ouverts: CleBloc[];
  aFaire: AFaire[];
  /** Le fil affiche le compositeur de notes (prospect uniquement). */
  notes: boolean;
  /** Nombre d'entrées visibles du fil (le reste sous « Voir tout »). */
  limiteFil: number;
};

const jours = (de: string, a: string) =>
  Math.round((new Date(`${a}T12:00:00Z`).getTime() - new Date(`${de}T12:00:00Z`).getTime()) / 86_400_000);

const dateFr = (ymd: string) => {
  const [y, m, d] = ymd.split("-");
  return `${d}/${m}${y === new Date().getFullYear().toString() ? "" : `/${y}`}`;
};

const quand = (ymd: string, today: string) => {
  const n = jours(today, ymd);
  if (n === 0) return "aujourd'hui";
  if (n === 1) return "demain";
  if (n === -1) return "hier";
  return n < 0 ? `il y a ${-n} j (${dateFr(ymd)})` : `le ${dateFr(ymd)}`;
};

// ---------------------------------------------------------------- prospect

function aFaireProspect(e: EtatFiche): AFaire[] {
  const out: AFaire[] = [];
  const code = e.stageCode;
  if (e.statut === "perdue") return [{ titre: "Fiche perdue", detail: "Réactivez-la si le projet repart.", ton: "attente" }];

  const relanceEnRetard = e.relance && e.relance < e.today;
  const relanceAujourdhui = e.relance === e.today;

  if (code === STAGE.RDV_TEL || code === STAGE.RENDEZ_VOUS) {
    if (e.rdv.date) {
      const passe = e.rdv.date < e.today;
      out.push({
        titre: `${e.rdv.type === "telephone" ? "Appel prévu" : "Rendez-vous"} ${quand(e.rdv.date, e.today)}${e.rdv.heure ? ` à ${e.rdv.heure.slice(0, 5)}` : ""}`,
        detail: passe
          ? "Le RDV est passé : notez son résultat (appel passé, devis à envoyer, à reprogrammer)."
          : code === STAGE.RDV_TEL
            ? "Appelez à l'heure prévue, puis notez le résultat."
            : "Préparez la visite ; le devis suit le rendez-vous.",
        href: e.telHref && e.rdv.type === "telephone" ? e.telHref : undefined,
        action: e.telHref && e.rdv.type === "telephone" ? "Appeler" : undefined,
        ton: passe ? "urgent" : e.rdv.date === e.today ? "urgent" : "normal",
      });
    } else {
      out.push({ titre: "RDV à planifier", detail: "Fixez la date avec « RDV fixé ».", ton: "urgent" });
    }
  } else if (code === STAGE.DEVIS_A_ENVOYER || (code === STAGE.RENDEZ_VOUS && !e.devis.nb)) {
    out.push(
      e.devis.nb
        ? { titre: "Envoyer le devis", detail: "Ouvrez-le puis « Envoyer au client ».", href: "#devis", action: "Devis", ton: "urgent" }
        : { titre: "Créer le devis", detail: "Le client l'attend : composez-le et envoyez-le.", href: "#devis", action: "Créer", ton: "urgent" },
    );
  } else if (code === STAGE.DEVIS_ENVOYE) {
    const depuis = e.devis.envoyeLe ? jours(e.devis.envoyeLe.toISOString().slice(0, 10), e.today) : null;
    out.push({
      titre: depuis != null ? `Devis envoyé il y a ${depuis} j` : "Devis envoyé",
      detail:
        depuis != null && depuis >= 30
          ? "Dernière relance, ou clôturez la fiche."
          : depuis != null && depuis >= 14
            ? "Relancez le client sur sa décision."
            : "Laissez-lui le temps ; relance à prévoir.",
      href: e.telHref ?? undefined,
      action: e.telHref ? "Appeler" : undefined,
      ton: depuis != null && depuis >= 14 ? "urgent" : "attente",
    });
  } else if (code === STAGE.PROJET_A_VENIR) {
    out.push({
      titre: e.relance ? `Projet à venir — relance ${quand(e.relance, e.today)}` : "Projet à venir",
      detail: e.relance ? undefined : "Programmez une relance pour ne pas le perdre.",
      ton: relanceEnRetard || relanceAujourdhui ? "urgent" : e.relance ? "attente" : "normal",
    });
  } else {
    // Prospection : à traiter, pas de réponse, rappeler, RDV à reprogrammer.
    out.push({
      titre: e.nbAppels ? `Rappeler ${e.nom}` : `Appeler ${e.nom}`,
      detail: e.nbAppels
        ? `${e.nbAppels} appel${e.nbAppels > 1 ? "s" : ""} déjà tenté${e.nbAppels > 1 ? "s" : ""}.${code === STAGE.RDV_TEL_A_REPROGRAMMER ? " Trouvez un nouveau créneau." : ""}`
        : "Jamais appelé : le premier appel rapide fait la différence.",
      href: e.telHref ?? undefined,
      action: e.telHref ? "Appeler" : undefined,
      ton: !e.nbAppels || relanceEnRetard || relanceAujourdhui ? "urgent" : "normal",
    });
  }

  if (e.relance && code !== STAGE.PROJET_A_VENIR && (relanceEnRetard || relanceAujourdhui))
    out.push({ titre: `Relance prévue ${quand(e.relance, e.today)}`, ton: "urgent" });
  return out;
}

// ---------------------------------------------------------------- client

function aFaireSchema(e: EtatFiche): AFaire | null {
  const v = e.validation;
  if (!v || v.statut === "annulee")
    return {
      titre: "Préparer le plan technique",
      detail: "Préparez-le ou ouvrez la validation au client.",
      href: "#espace-client",
      action: "Espace client",
      ton: "urgent",
    };
  if (v.statut === "demandee")
    return { titre: "Schéma : en attente du client", detail: "Le client configure et valide son chantier.", href: "#espace-client", ton: "attente" };
  if (v.statut === "validee")
    return { titre: "Vérifier le schéma du client", detail: "Corrigez si besoin puis générez le PDF.", href: "#espace-client", action: "Vérifier", ton: "urgent" };
  if (v.statut === "approuvee") {
    if (e.docageActif && v.docageStatut === "en_cours")
      return { titre: "Signature du schéma en cours", detail: "Le client signe depuis son espace client (ou l'invitation Docage).", href: "#espace-client", ton: "attente" };
    if (e.docageActif && !e.fabricantDepose)
      return { titre: "Déposer le schéma du fabricant", detail: "Puis l'envoyer en signature.", href: "#espace-client", action: "Déposer", ton: "urgent" };
    return {
      titre: v.docageStatut && v.docageStatut !== "en_cours" ? "Renvoyer le schéma en signature" : "Envoyer le schéma en signature",
      href: "#espace-client",
      action: "Envoyer",
      ton: "urgent",
    };
  }
  return null; // signee
}

function aFaireClient(e: EtatFiche): AFaire[] {
  const out: AFaire[] = [];
  const code = e.stageCode;
  if (code === STAGE.ANNULEE) {
    if (e.encaisse > 0) out.push({ titre: "Commande annulée — paiements reçus", detail: "Vérifiez le remboursement.", href: "#paiements", ton: "urgent" });
    return out.length ? out : [{ titre: "Commande annulée", ton: "attente" }];
  }
  if (e.devis.choixRequis)
    out.push({ titre: "Marquer le devis signé", detail: "Il fixe le montant et la facturation.", href: "#devis", action: "Devis", ton: "urgent" });

  const d = e.dates;
  let acompteSignale = false;
  if (code === STAGE.ACOMPTE_ATTENTE) {
    acompteSignale = true;
    out.push({
      titre: "Acompte à encaisser",
      detail: "Saisissez-le dès réception : la fiche passe seule en « À métrer ».",
      href: "#paiements",
      action: "Paiement",
      ton: "urgent",
    });
    if (!d.metre) out.push({ titre: "Proposer une date de métré", detail: "À planifier dès l'acompte reçu.", href: "#chantier", ton: "normal" });
  } else if (code === STAGE.A_METRER || code === STAGE.SIGNEE || !code) {
    out.push(
      d.metre
        ? {
            titre: `Visite de métré ${quand(d.metre, e.today)}`,
            detail: d.metre < e.today ? "Saisissez le relevé du métré." : undefined,
            href: d.metre < e.today ? "#metre" : "#chantier",
            action: d.metre < e.today ? "Saisir" : undefined,
            ton: d.metre <= e.today ? "urgent" : "attente",
          }
        : { titre: "Planifier la visite de métré", href: "#chantier", action: "Planifier", ton: "urgent" },
    );
  } else if (code === STAGE.METRE_REALISE) {
    if (!e.metreSaisi) out.push({ titre: "Saisir le relevé du métré", href: "#metre", action: "Saisir", ton: "urgent" });
    const s = aFaireSchema(e);
    if (s) out.push(s);
    else
      out.push({
        titre: "Schéma signé : passer la commande",
        detail: "Commande envoyée au fabricant ? Cliquez « Commande passée ».",
        href: "#avancer",
        action: "Commande passée",
        ton: "urgent",
      });
  } else if (code === STAGE.COMMANDE_FOURNISSEUR || code === STAGE.EN_LIVRAISON) {
    const s = e.validation?.statut === "signee" ? null : aFaireSchema(e);
    if (s) out.push({ ...s, detail: "Commande sans schéma signé : à régulariser.", ton: "urgent" });
    out.push(
      d.livraisonPrevue
        ? { titre: `Livraison prévue ${quand(d.livraisonPrevue, e.today)}`, href: "#chantier", ton: d.livraisonPrevue < e.today ? "urgent" : "attente" }
        : { titre: "Renseigner la date de livraison", href: "#chantier", action: "Chantier", ton: "normal" },
    );
    if (!d.posePrevue) out.push({ titre: "Planifier la pose", href: "#chantier", action: "Planifier", ton: "normal" });
  } else if (code === STAGE.POSE_A_PLANIFIER) {
    out.push({
      titre: "Fixer la date de pose",
      detail: "La pergola est livrée : la date saisie fait passer la fiche en « Pose planifiée ».",
      href: "#chantier",
      action: "Planifier",
      ton: "urgent",
    });
  } else if (code === STAGE.TERMINE) {
    out.push({ titre: "Chantier terminé et soldé", detail: "Pensez à demander un avis client.", ton: "ok" });
  } else if (code === STAGE.POSE_PLANIFIEE) {
    out.push(
      d.posePrevue
        ? { titre: `Pose ${quand(d.posePrevue, e.today)}`, detail: d.posePrevue < e.today ? "Pose passée : marquez-la « Posée »." : undefined, href: "#chantier", ton: d.posePrevue <= e.today ? "urgent" : "attente" }
        : { titre: "Fixer la date de pose", href: "#chantier", action: "Planifier", ton: "urgent" },
    );
  } else if (code === STAGE.SAV) {
    out.push({ titre: "SAV en cours", detail: "Suivez l'intervention dans le fil et les documents.", href: "#documents", ton: "normal" });
  }

  // Argent (base TTC uniquement — jamais le HT).
  if (e.ttc == null) out.push({ titre: "Montant TTC inconnu", detail: "Marquez le devis signé.", href: "#devis", ton: "urgent" });
  else {
    const reste = Math.round((e.ttc - e.encaisse) * 100) / 100;
    if (e.encaisse <= 0 && !acompteSignale) out.push({ titre: "Acompte à encaisser", href: "#paiements", action: "Paiement", ton: "urgent" });
    else if (reste > 0 && (code === STAGE.POSEE || code === STAGE.SAV))
      out.push({ titre: `Solde à encaisser : ${reste.toLocaleString("fr-FR", { minimumFractionDigits: 2 })} €`, href: "#paiements", action: "Paiement", ton: "urgent" });
  }

  if (!out.length) out.push({ titre: "Rien d'urgent", detail: "Le chantier suit son cours.", ton: "ok" });
  return out;
}

// ---------------------------------------------------------------- disposition

const PRIORITE_CLIENT: Record<string, CleBloc[]> = {
  [STAGE.SIGNEE]: ["paiements", "devis", "espace"],
  [STAGE.ACOMPTE_ATTENTE]: ["paiements", "devis", "espace"],
  [STAGE.A_METRER]: ["metre", "chantier", "espace"],
  [STAGE.METRE_REALISE]: ["espace", "metre"],
  [STAGE.COMMANDE_FOURNISSEUR]: ["espace", "chantier"],
  [STAGE.EN_LIVRAISON]: ["chantier", "espace"],
  [STAGE.POSE_A_PLANIFIER]: ["chantier", "espace"],
  [STAGE.POSE_PLANIFIEE]: ["chantier", "espace"],
  [STAGE.POSEE]: ["paiements", "factures", "chantier"],
  [STAGE.TERMINE]: ["documents", "garanties"],
  [STAGE.SAV]: ["garanties", "documents", "chantier"],
  [STAGE.ANNULEE]: ["paiements", "factures"],
};

const CONTEXTE_CLIENT: CleBloc[] = [
  "espace",
  "chantier",
  "metre",
  "devis",
  "factures",
  "paiements",
  "documents",
  "coordonnees",
  "dossier",
  "produit",
  "garanties",
  "emails",
  "origine",
];

export function dispositionFiche(e: EtatFiche): Disposition {
  if (e.isClient) {
    const priorite = [...(PRIORITE_CLIENT[e.stageCode ?? ""] ?? ["espace", "chantier"])];
    // Pas d'acompte encore : le paiement remonte dans le contexte, ouvert.
    const contexte = CONTEXTE_CLIENT.filter((b) => !priorite.includes(b));
    const ouverts: CleBloc[] = [...priorite];
    if (e.devis.choixRequis || e.ttc == null) ouverts.push("devis");
    if (e.ttc != null && e.encaisse <= 0) ouverts.push("paiements");
    return { priorite, contexte, ouverts, aFaire: aFaireClient(e).slice(0, 4), notes: false, limiteFil: 5 };
  }

  const cycle2 = e.stageCode === STAGE.RENDEZ_VOUS || e.stageCode === STAGE.DEVIS_ENVOYE;
  const devisEnJeu = cycle2 || e.stageCode === STAGE.DEVIS_A_ENVOYER || e.devis.nb > 0;
  const contexte: CleBloc[] = devisEnJeu
    ? ["devis", "coordonnees", "meta", "produit", "documents", "emails", "origine"]
    : ["coordonnees", "meta", "devis", "documents", "emails", "origine"];
  const ouverts: CleBloc[] = ["coordonnees"];
  if (devisEnJeu) ouverts.push("devis");
  else ouverts.push("meta");
  if (e.demandeSite) {
    // Ce que le client a configuré / écrit sur le site : l'accroche de l'appel.
    contexte.splice(contexte.indexOf("meta"), 1);
    contexte.unshift("meta");
    ouverts.push("meta");
  }
  return { priorite: [], contexte, ouverts, aFaire: aFaireProspect(e).slice(0, 3), notes: true, limiteFil: 12 };
}
