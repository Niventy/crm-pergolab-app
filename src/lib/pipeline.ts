// Règles du pipeline partagées client / serveur (pur, sans DB).

export type StageLike = {
  cycle: number;
  isGagnee: boolean;
  isPerdue: boolean;
};

export type Statut = "en_cours" | "gagnee" | "perdue";

// Statut dérivé de l'étape — UNE seule définition (elle était dupliquée 5 fois).
// perdue prime (KO, Annulée) ; « gagnée » est COLLANT sur tout le cycle 3.
export function statutPourStage(stage: StageLike): Statut {
  if (stage.isPerdue) return "perdue";
  if (stage.isGagnee || stage.cycle === 3) return "gagnee";
  return "en_cours";
}

// Cycles de vente.
export const CYCLE_PROSPECTION = 1;
export const CYCLE_CLOSING = 2;
export const CYCLE_CHANTIER = 3;

// Clés stables des étapes (colonne stages.code). Le code s'appuie sur ces clés,
// jamais sur le nom affiché — l'équipe peut renommer une étape librement.
export const STAGE = {
  A_TRAITER: "a_traiter",
  PAS_DE_REPONSE: "pas_de_reponse",
  RAPPELER: "rappeler",
  RDV_TEL: "rdv_telephonique",
  // Le prospect n'a pas répondu au RDV téléphonique prévu : à relancer, nouveau créneau.
  RDV_TEL_A_REPROGRAMMER: "rdv_tel_a_reprogrammer",
  DEVIS_A_ENVOYER: "devis_a_envoyer",
  // Prospect intéressé, projet plus tard (à relancer) — pas une perte.
  PROJET_A_VENIR: "projet_a_venir",
  HORS_ZONE_KO: "hors_zone_ko",
  NON_QUALIFIE_KO: "non_qualifie_ko",
  RENDEZ_VOUS: "rendez_vous",
  DEVIS_ENVOYE: "devis_envoye",
  SIGNEE: "signee",
  KO: "ko",
  // Signé, acompte pas encore reçu : 1ʳᵉ étape client (le 1er paiement → À métrer).
  ACOMPTE_ATTENTE: "acompte_attente",
  A_METRER: "a_metrer",
  METRE_REALISE: "metre_realise",
  COMMANDE_FOURNISSEUR: "commande_fournisseur",
  EN_LIVRAISON: "en_livraison",
  // Livré, date de pose pas encore fixée.
  POSE_A_PLANIFIER: "pose_a_planifier",
  POSE_PLANIFIEE: "pose_planifiee",
  POSEE: "posee",
  // Posé ET tout encaissé (automatique au paiement du solde).
  TERMINE: "termine",
  SAV: "sav",
  ANNULEE: "annulee",
} as const;

export type StageCode = (typeof STAGE)[keyof typeof STAGE];

// Nom par défaut → code (seed + migration des étapes existantes).
export const STAGE_CODE_PAR_NOM: Record<string, StageCode> = {
  "À traiter": STAGE.A_TRAITER,
  "Pas de réponse": STAGE.PAS_DE_REPONSE,
  Rappeler: STAGE.RAPPELER,
  "RDV Téléphonique": STAGE.RDV_TEL,
  "RDV téléphonique à reprogrammer": STAGE.RDV_TEL_A_REPROGRAMMER,
  "Devis à envoyer": STAGE.DEVIS_A_ENVOYER,
  "Projet à venir": STAGE.PROJET_A_VENIR,
  "Hors Zone KO": STAGE.HORS_ZONE_KO,
  "Non qualifié KO": STAGE.NON_QUALIFIE_KO,
  "Rendez-vous": STAGE.RENDEZ_VOUS,
  "Devis envoyé": STAGE.DEVIS_ENVOYE,
  "En attente de signature": STAGE.DEVIS_ENVOYE,
  Signée: STAGE.SIGNEE,
  KO: STAGE.KO,
  "Acompte en attente": STAGE.ACOMPTE_ATTENTE,
  "À métrer": STAGE.A_METRER,
  "Métré réalisé": STAGE.METRE_REALISE,
  "Schéma à valider": STAGE.METRE_REALISE,
  "Commande fournisseur": STAGE.COMMANDE_FOURNISSEUR,
  "En livraison": STAGE.EN_LIVRAISON,
  "Pose à planifier": STAGE.POSE_A_PLANIFIER,
  "Pose planifiée": STAGE.POSE_PLANIFIEE,
  Posée: STAGE.POSEE,
  Terminé: STAGE.TERMINE,
  SAV: STAGE.SAV,
  Annulée: STAGE.ANNULEE,
};

// Raisons de perte (enum raison_perte) — libellés partagés fiche / Kanban.
// Les leads K.O depuis plus de DELAI_KO_JOURS (leads.perdu_at, tenu par trigger)
// sont masqués de la recherche ⌘K et de la Liste (bouton pour les réafficher).
export const DELAI_KO_JOURS = 90;

// Date de signature saisie au passage en « Signée » (YYYY-MM-DD, pas dans le
// futur, pas avant 2020) ; null = invalide → on garde la date existante / du jour.
export const dateSignatureValide = (d: string | null | undefined): string | null => {
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  const t = new Date(`${d}T12:00:00Z`).getTime();
  if (Number.isNaN(t) || d < "2020-01-01" || t > Date.now() + 86_400_000) return null;
  return d;
};
export const estKoAncien = (l: { statut: string; perduAt: Date | string | null }, maintenant: number): boolean =>
  l.statut === "perdue" &&
  !!l.perduAt &&
  maintenant - new Date(l.perduAt).getTime() > DELAI_KO_JOURS * 86_400_000;

// K.O de prospection sans justification : « Hors Zone KO » (aucune saisie, raison
// posée d'office) · « Non qualifié KO » (commentaire facultatif, raison pré-remplie).
export const KO_SANS_SAISIE: string[] = [STAGE.HORS_ZONE_KO];
export const raisonAutoPour = (code: string | null | undefined): string | null =>
  code === STAGE.HORS_ZONE_KO || code === STAGE.NON_QUALIFIE_KO ? "non_qualifie" : null;
// Commentaire obligatoire en prospection / closing, SAUF ces étapes (et le cycle 3).
export const commentaireRequisPour = (s: { code: string | null; cycle: number }): boolean =>
  s.cycle !== 3 &&
  s.code !== STAGE.PAS_DE_REPONSE &&
  s.code !== STAGE.RDV_TEL_A_REPROGRAMMER &&
  s.code !== STAGE.HORS_ZONE_KO &&
  s.code !== STAGE.NON_QUALIFIE_KO;

export const RAISONS_PERTE: { value: string; label: string }[] = [
  { value: "prix", label: "Prix" },
  { value: "delai", label: "Délai" },
  { value: "concurrent", label: "Concurrent" },
  { value: "injoignable", label: "Injoignable" },
  { value: "annule", label: "Projet annulé" },
  { value: "non_qualifie", label: "Non qualifié / hors zone" },
  { value: "autre", label: "Autre" },
];
