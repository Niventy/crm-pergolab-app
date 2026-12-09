import { and, desc, eq, isNotNull, isNull, ne } from "drizzle-orm";
import { db } from "@/db";
import { devis, leads, profiles, stages, validationsChantier } from "@/db/schema";
import {
  AVERTISSEMENT_SANS_SCHEMA,
  commandeSansSchema,
  configurationOuverte,
  lireMetre,
  metreComplet,
  metreRealise,
  type ReferencesSchema,
} from "@/lib/chantier-validation";
import { STAGE } from "@/lib/pipeline";
import {
  configDepuisDevis,
  lireConfig,
  lireSchemaEnregistre,
  resumeConfig,
  resumeDetails,
  type ConfigClient,
  type DetailsClient,
} from "@/lib/schema-production";
import { chargerOptionsConfigurateur as getOptionsConfigurateur } from "@/lib/options-configurateur";
import type { OptionSM } from "@/app/(app)/leads/[id]/devis/[devisId]/sur-mesure";

// Devis de référence du chantier : le devis signé, sinon le plus récent retenu.
export async function devisReference(leadId: string) {
  const rows = await db
    .select()
    .from(devis)
    .where(eq(devis.leadId, leadId))
    .orderBy(desc(devis.createdAt));
  return rows.find((d) => d.accepteAt) ?? rows.find((d) => d.statut !== "Non retenu") ?? null;
}

// Dernière validation non annulée de la fiche.
export async function validationCourante(leadId: string) {
  const [v] = await db
    .select()
    .from(validationsChantier)
    .where(and(eq(validationsChantier.leadId, leadId), ne(validationsChantier.statut, "annulee")))
    .orderBy(desc(validationsChantier.demandeeAt))
    .limit(1);
  return v ?? null;
}

// Données du configurateur client : options proposées (actives + celles déjà
// utilisées), référence (devis signé + métré) et configuration de départ (la
// dernière envoyée par le client si l'équipe a rouvert, sinon la référence).
export async function donneesConfigurateur(leadId: string): Promise<{
  options: OptionSM[];
  reference: ConfigClient;
  initiale: ConfigClient;
  detailsInitiaux: DetailsClient | null; // précisions du dernier plan (équipe ou client)
  references: ReferencesSchema;
} | null> {
  const [lead] = await db
    .select({ metre: leads.metre })
    .from(leads)
    .where(and(eq(leads.id, leadId), isNull(leads.deletedAt)))
    .limit(1);
  if (!lead) return null;
  const [ref, toutes, [derniere]] = await Promise.all([
    devisReference(leadId),
    getOptionsConfigurateur(true),
    db
      .select({
        schema: validationsChantier.schema,
        details: validationsChantier.details,
        statut: validationsChantier.statut,
        prepareAt: validationsChantier.prepareAt,
        prepareParNom: profiles.nom,
      })
      .from(validationsChantier)
      .leftJoin(profiles, eq(profiles.id, validationsChantier.preparePar))
      // Dernier plan ENREGISTRÉ (préparé par l'équipe ou envoyé par le client) ;
      // une nouvelle demande vide ne l'efface pas.
      .where(and(eq(validationsChantier.leadId, leadId), isNotNull(validationsChantier.schema)))
      .orderBy(desc(validationsChantier.demandeeAt))
      .limit(1),
  ]);
  const metre = lireMetre(lead.metre);
  const reference = configDepuisDevis({ config: ref?.config ?? null, metre, options: toutes });
  // Configuration du devis seul (sans les cotes du métré) : ce que le client a signé.
  const auDevis = ref?.config ? configDepuisDevis({ config: ref.config, metre: null, options: toutes }) : null;
  const precedente = lireSchemaEnregistre(derniere?.schema)?.config ?? null;
  const utilisees = new Set(
    [reference, precedente]
      .filter((c): c is ConfigClient => !!c)
      .flatMap((c) => [...Object.values(c.fermetures), ...c.equipements.map((e) => e.optionId)])
      .filter((x): x is string => !!x),
  );
  const options = toutes.filter((o) => o.actif !== false || utilisees.has(o.id));
  const relue = precedente ? lireConfig(precedente, options) : null;
  const detailsInitiaux = (derniere?.details as DetailsClient | null) ?? null;
  // Plan préparé par l'équipe : seulement s'il n'a pas encore été repris par le client.
  const prepare =
    derniere?.prepareAt && derniere.statut === "demandee" && relue?.ok
      ? {
          par: derniere.prepareParNom ?? "votre conseiller",
          le: derniere.prepareAt.toISOString(),
          resume: [...resumeConfig(relue.config, options), ...(detailsInitiaux ? resumeDetails(detailsInitiaux) : [])],
        }
      : null;
  return {
    options,
    reference,
    initiale: relue?.ok ? relue.config : reference,
    detailsInitiaux,
    references: {
      devis: auDevis
        ? {
            numero: ref?.numero ?? null,
            signeLe: ref?.accepteAt ? ref.accepteAt.toISOString() : null,
            resume: resumeConfig(auDevis, toutes).filter((l) => !l.startsWith("— × —")),
          }
        : null,
      metre: metre && (metre.remarques || metreComplet(metre)) ? metre : null,
      prepare,
    },
  };
}

// État du déroulé pour une fiche : métré réalisé, configurateur ouvert au client.
export async function etatValidation(leadId: string) {
  const [[lead], courante] = await Promise.all([
    db
      .select({ metre: leads.metre, dateMetre: leads.dateMetre, stageCode: stages.code })
      .from(leads)
      .leftJoin(stages, eq(stages.id, leads.stageId))
      .where(and(eq(leads.id, leadId), isNull(leads.deletedAt)))
      .limit(1),
    validationCourante(leadId),
  ]);
  if (!lead) return null;
  const metreFait = metreRealise(lead);
  return {
    courante,
    stageCode: lead.stageCode,
    metreFait,
    ouverte: configurationOuverte({
      annulee: lead.stageCode === STAGE.ANNULEE,
      statutValidation: courante?.statut,
      metreFait,
    }),
  };
}

// Avertissement à afficher après un déplacement d'étape (commande sans schéma validé).
export async function avertissementSchema(leadId: string): Promise<string | null> {
  const e = await etatValidation(leadId);
  return e && commandeSansSchema(e.stageCode, e.courante?.statut) ? AVERTISSEMENT_SANS_SCHEMA : null;
}
