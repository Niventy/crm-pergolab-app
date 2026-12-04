// Feuille de route du projet affichée au client (espace client). Chaque étape
// est déduite des DONNÉES de la fiche (devis signé, validation, paiements,
// dates, étape cycle 3), pas seulement du nom de l'étape CRM : une étape est
// « faite » dès que sa preuve existe. Étape en cours = 1ʳᵉ non faite.
// Module PUR.
import { STAGE } from "@/lib/pipeline";
import { etapeAtteinte } from "@/lib/chantier-validation";

export type EtapeRoute = {
  cle: string;
  label: string;
  fait: boolean;
  detail: string | null; // date / précision sous le libellé
};

// Ordre réel : Devis accepté → Acompte → Visite de métré → Validation du schéma
// → Délai → Livraison → Installation → Dossier finalisé.

export function feuilleDeRoute(f: {
  stageCode: string | null;
  devisAccepteLe: string | null; // YYYY-MM-DD (Paris)
  validation: { statut: string; reponduLe: string | null; signeeLe: string | null } | null;
  metreFait: boolean; // métré saisi / daté / étape ≥ Métré réalisé
  dateMetre: string | null; // YYYY-MM-DD
  configurationOuverte: boolean; // configurateur proposé au client
  premierPaiement: { date: string; montant: number } | null;
  dateLivraisonPrevue: string | null;
  dateLivraisonPrevueFin: string | null; // fourchette « entre le … et le … »
  dateLivraisonReelle: string | null;
  datePosePrevue: string | null;
  datePoseReelle: string | null;
  solde: boolean; // TTC connu et entièrement réglé
  resteTtc: number | null;
  today: string; // YYYY-MM-DD (Paris)
  fmtDate: (ymd: string) => string;
  fmtEuros: (n: number) => string;
}): EtapeRoute[] {
  const atteint = (code: string) => etapeAtteinte(f.stageCode, code);
  const d = (x: string | null) => (x ? f.fmtDate(x) : null);
  const prevue =
    f.dateLivraisonPrevue && f.dateLivraisonPrevueFin && f.dateLivraisonPrevueFin !== f.dateLivraisonPrevue
      ? `entre le ${d(f.dateLivraisonPrevue)} et le ${d(f.dateLivraisonPrevueFin)}`
      : f.dateLivraisonPrevue
        ? `le ${d(f.dateLivraisonPrevue)}`
        : null;

  // Anciens chantiers commandés avant le configurateur : comptés faits, sauf si le
  // client a encore la validation ouverte (commande passée sans son accord).
  const validee =
    f.validation?.statut === "signee" || (atteint(STAGE.COMMANDE_FOURNISSEUR) && !f.configurationOuverte);
  const livre = !!f.dateLivraisonReelle && f.dateLivraisonReelle <= f.today;
  const livree = livre || atteint(STAGE.POSE_A_PLANIFIER);
  const posee = atteint(STAGE.POSEE);

  return [
    {
      cle: "devis",
      label: "Devis accepté",
      fait: true, // fiche client = devis signé
      detail: f.devisAccepteLe ? `Le ${f.fmtDate(f.devisAccepteLe)}` : null,
    },
    {
      cle: "acompte",
      label: "Acompte reçu",
      fait: !!f.premierPaiement,
      detail: f.premierPaiement
        ? `${f.fmtEuros(f.premierPaiement.montant)} reçu le ${f.fmtDate(f.premierPaiement.date)}`
        : null,
    },
    {
      cle: "metre",
      label: "Visite de métré",
      fait: f.metreFait,
      detail: f.metreFait
        ? f.dateMetre
          ? `Réalisée le ${f.fmtDate(f.dateMetre)}`
          : null
        : "Votre conseiller vous contacte pour fixer le rendez-vous",
    },
    {
      cle: "schema",
      label: "Validation et signature du schéma technique",
      fait: validee,
      detail:
        f.validation?.statut === "signee"
          ? f.validation.signeeLe
            ? `Signé le ${f.fmtDate(f.validation.signeeLe)}`
            : "Signé"
          : f.validation?.statut === "approuvee"
            ? "À signer : document envoyé par email par votre conseiller"
            : f.validation?.statut === "validee"
              ? "En cours de vérification par votre conseiller"
              : validee
                ? null
                : f.configurationOuverte
                  ? "À faire : vérifiez et validez votre chantier ci-dessus"
                  : "Ouverte après la visite de métré",
    },
    {
      cle: "delai",
      label: "Délai de livraison",
      fait: !!(f.dateLivraisonPrevue || f.dateLivraisonReelle) || livree,
      detail:
        f.dateLivraisonPrevue && !livree
          ? `Livraison prévue ${prevue}`
          : atteint(STAGE.COMMANDE_FOURNISSEUR) && !livree
            ? "Votre pergola est en fabrication"
            : null,
    },
    {
      cle: "livraison",
      label: "Date de livraison",
      fait: livree,
      detail:
        f.dateLivraisonReelle && livre
          ? `Livrée le ${d(f.dateLivraisonReelle)}`
          : !livree && f.dateLivraisonPrevue
            ? `Prévue ${prevue}`
            : null,
    },
    {
      cle: "installation",
      label: "Installation réalisée",
      fait: posee,
      detail: posee
        ? f.datePoseReelle
          ? `Le ${d(f.datePoseReelle)}`
          : null
        : f.datePosePrevue
          ? `Pose prévue le ${d(f.datePosePrevue)}`
          : null,
    },
    {
      cle: "dossier",
      label: "Dossier finalisé",
      fait: posee && f.solde,
      detail:
        posee && !f.solde && f.resteTtc != null && f.resteTtc > 0
          ? `Reste à régler : ${f.fmtEuros(f.resteTtc)}`
          : null,
    },
  ];
}
