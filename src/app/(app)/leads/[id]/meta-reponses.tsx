import { humanise } from "@/lib/format";

// Réponses du formulaire (Meta Lead Ads ou site pergolab.fr) telles que le prospect les a saisies :
// l'accroche de l'appel. Elles dormaient dans `raw_payload` sans être affichées.
// On EXCLUT les champs techniques ET ceux déjà repris dans la fiche (identité,
// code postal, dimensions, créneau, installation…) : ils sont dans « Coordonnées
// & projet », éditables — pas de doublon.
const TECHNIQUES = new Set([
  "id", "lead_id", "leadgen_id", "form_id", "form_name", "ad_id", "adset_id", "campaign_id",
  "page_id", "page_name", "created_time", "created_at", "date_created", "sheet_date",
  "date_creation", "platform", "plateforme", "is_organic", "field_data", "fields",
  "form_response", "raw", "source", "adgroup_id", "ad_name", "adset_name", "campaign_name",
  "campagne", "email", "email_address", "mail", "telephone", "téléphone", "phone",
  "phone_number", "tel", "nom", "full_name", "name", "full name", "first_name", "last_name",
  "prenom", "prénom", "nom_famille", "codepostal", "code_postal", "code postal", "zip",
  "postal_code", "cp",
  // déjà mappés dans la fiche par le webhook (inbound/route.ts)
  "typeprojet", "type_projet", "type de projet", "type_de_projet", "projet",
  "dimensions", "dimension", "taille", "gamme",
  "datesouhaiteeappel", "date_souhaitee_appel", "creneau", "créneau", "horaire", "disponibilite",
  "dateinstallation", "date_installation", "installation", "delai", "délai",
  // ciblage publicitaire : le client final s'en fiche (audience « BROAD », UTM…)
  "audience", "audience_name", "adset", "ad_set", "targeting", "lead_status",
  "fbclid", "ip", "user_agent", "row", "sheet", "form",
]);
// Préfixes techniques (ciblage, tracking) exclus quelle que soit la suite.
const PREFIXES_TECHNIQUES = /^(utm_|ad_|adset|audience|campaign|form_|page_|lead_|fb_|ig_)/i;

const LABELS: Record<string, string> = {
  typeprojet: "Type de projet",
  type_projet: "Type de projet",
  type_de_projet: "Type de projet",
  projet: "Projet",
  dimensions: "Dimensions",
  dimension: "Dimensions",
  taille: "Taille",
  gamme: "Gamme",
  datesouhaiteeappel: "Créneau d'appel souhaité",
  date_souhaitee_appel: "Créneau d'appel souhaité",
  creneau: "Créneau d'appel souhaité",
  créneau: "Créneau d'appel souhaité",
  horaire: "Horaire souhaité",
  disponibilite: "Disponibilité",
  dateinstallation: "Installation souhaitée",
  date_installation: "Installation souhaitée",
  installation: "Installation souhaitée",
  delai: "Délai",
  délai: "Délai",
  budget: "Budget",
  surface: "Surface",
  ville: "Ville",
  city: "Ville",
  adresse: "Adresse",
  message: "Message",
  produit: "Modèle",
  prix_estime: "Prix estimé sur le site",
  couleur: "Couleur",
  pose: "Pose",
  accessoires: "Accessoires",
  fermetures: "Fermetures",
  type: "Type de demande",
  commentaire: "Commentaire",
  question: "Question",
};

// Toutes les réponses jointes par Niventy OS (`reponses`, objet ou JSON en texte).
function reponsesJointes(obj: Record<string, unknown>): Record<string, unknown> {
  let r = obj.reponses;
  if (typeof r === "string") {
    try {
      r = JSON.parse(r);
    } catch {
      return {};
    }
  }
  return r && typeof r === "object" && !Array.isArray(r) ? (r as Record<string, unknown>) : {};
}

function flatten(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== "object") return {};
  const obj = payload as Record<string, unknown>;
  const fd = obj.field_data ?? obj.fields ?? obj.form_response;
  const flat: Record<string, unknown> = { ...reponsesJointes(obj), ...obj };
  delete flat.reponses;
  if (Array.isArray(fd)) {
    for (const f of fd as Array<Record<string, unknown>>) {
      const name = typeof f.name === "string" ? f.name : undefined;
      const values = f.values ?? f.value;
      if (name) flat[name] = Array.isArray(values) ? values.join(", ") : values;
    }
  }
  return flat;
}

/** Lead venu du formulaire du site pergolab.fr (et non d'une publicité Meta). */
export function estLeadSite(payload: unknown): boolean {
  if (!payload || typeof payload !== "object") return false;
  const p = String((payload as Record<string, unknown>).platform ?? (payload as Record<string, unknown>).plateforme ?? "");
  return /^(site|web)$/i.test(p.trim());
}

// Champs du site qui ne sont PAS repris ailleurs dans la fiche.
const GARDES_SITE = new Set(["installation", "audience", "produit"]);
const COTES: Record<string, string> = { front: "Avant", back: "Arrière", left: "Gauche", right: "Droite" };
// Textes libres : affichés tels quels, en entier.
const TEXTES_LIBRES = new Set(["message", "commentaire", "question", "remarque", "remarques"]);

export type ReponseMeta = { label: string; valeur: string; texte?: boolean };

export function extraireReponsesMeta(payload: unknown): ReponseMeta[] {
  const flat = flatten(payload);
  const site = estLeadSite(payload);
  const out: ReponseMeta[] = [];
  const vus = new Set<string>();
  for (const [k, v] of Object.entries(flat)) {
    const key = k.trim();
    const bas = key.toLowerCase();
    const garde = site && GARDES_SITE.has(bas);
    if (!garde && (TECHNIQUES.has(bas) || PREFIXES_TECHNIQUES.test(key))) continue;
    if (v == null || typeof v === "object") continue;
    let s = String(v).trim();
    if (!s) continue;
    // « audience » et « produit » donnent le même modèle : une seule ligne.
    const cle = bas === "audience" ? "produit" : bas;
    if (vus.has(cle)) continue;
    vus.add(cle);
    const texte = TEXTES_LIBRES.has(bas);
    if (bas === "fermetures") s = s.replace(/\b(front|back|left|right)\s*:/gi, (_, c: string) => `${COTES[c.toLowerCase()]} :`);
    const label =
      (site && bas === "installation" ? "Installation" : site && bas === "surface" ? "Surface de pose" : null) ??
      LABELS[cle.replace(/\s+/g, "_")] ??
      key.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
    out.push({ label, valeur: texte ? s : humanise(s), texte });
  }
  // Le message du client en premier : c'est l'essentiel de sa demande.
  return [...out.filter((r) => r.texte), ...out.filter((r) => !r.texte)];
}

export function MetaReponses({ payload }: { payload: unknown }) {
  const reponses = extraireReponsesMeta(payload);
  if (reponses.length === 0) return null;
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
      {reponses.map((r, i) =>
        r.texte ? (
          <div key={i} className="rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 sm:col-span-2">
            <dt className="text-[0.65rem] uppercase tracking-wide text-amber-800">{r.label}</dt>
            <dd className="mt-0.5 whitespace-pre-wrap text-sm text-foreground">{r.valeur}</dd>
          </div>
        ) : (
          <div key={i} className="rounded-md bg-muted/40 px-2.5 py-1.5">
            <dt className="text-[0.65rem] uppercase tracking-wide text-muted-foreground">{r.label}</dt>
            <dd className="text-sm text-foreground">{r.valeur}</dd>
          </div>
        ),
      )}
    </dl>
  );
}
