"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FileSignature,
  FileText,
  Loader2,
  Pencil,
  RotateCcw,
  Send,
  Undo2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { formatHorodatage } from "@/lib/format";
import { ouvrirDans } from "@/lib/ouvrir-dans";
import type { StatutValidation } from "@/lib/chantier-validation";
import {
  resumeDetails,
  type ConfigClient,
  type DetailsClient,
  type SchemaEnregistre,
} from "@/lib/schema-production";
import { Configurateur, SchemaSVG, type OptionClient } from "@/app/espace/[jeton]/configurateur";
import { getDocumentUrl } from "./documents-actions";
import {
  approuverSchema,
  corrigerSchema,
  demanderValidation,
  preparerSchema,
  joindreSchemaSigne,
  revenirVerification,
  rouvrirConfiguration,
} from "./validation-actions";
import { EnvoiSignatureDocage, SchemaFabricant, type SchemaFabricantDTO, type SignatureDocageDTO } from "./signature-docage";

export type ValidationDTO = {
  statut: StatutValidation;
  reponduAt: string | null;
  ip: string | null;
  schema: SchemaEnregistre | null;
  details: DetailsClient | null;
  corrigeAt: string | null;
  approuveeAt: string | null;
  signeeAt: string | null;
  pdfDocumentId: string | null;
  signeeDocumentId: string | null;
  preuveDocumentId: string | null; // preuve de signature Docage
  prepareAt: string | null; // plan technique préparé par l'équipe
  prepareParNom: string | null;
};

// Données du configurateur pour l'équipe (préparer avant le client / corriger).
export type EditionSchema = {
  options: OptionClient[];
  initiale: ConfigClient;
  detailsInitiaux: DetailsClient | null;
};

const DETAILS_VIDES: DetailsClient = {
  coteMaison: null,
  ouvertureLames: null,
  sol: null,
  solPrecision: null,
  hauteurDispoMm: null,
  photos: [],
};

const BTN =
  "inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-50";
const BTN_PRIMAIRE =
  "inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50";

// Schéma de production : configuré par le client dans son espace (après le
// métré), VÉRIFIÉ (et corrigé si besoin) par l'ADV, puis signé électroniquement
// (2ᵉ signature après le devis, Google Workspace) → PDF signé joint à la fiche.
export function ValidationChantier({
  leadId,
  validation,
  ouverte,
  sansSchema,
  edition,
  clientEmail,
  clientMobile,
  libellesOptions,
  signature,
  fabricant,
}: {
  leadId: string;
  validation: ValidationDTO | null;
  ouverte: boolean; // configurateur proposé au client
  sansSchema: string | null; // avertissement : commande passée sans schéma signé
  edition: EditionSchema | null; // préparer (avant envoi du client) ou corriger (« à vérifier »)
  clientEmail: string | null;
  clientMobile: string | null; // mobile +33 (code SMS Docage), sinon code par email
  libellesOptions: Record<string, string>; // id option → libellé (dessin)
  signature: SignatureDocageDTO;
  fabricant: SchemaFabricantDTO;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [confirmer, setConfirmer] = useState<null | "rouvrir" | "approuver" | "revenir">(null);
  const [corriger, setCorriger] = useState(false);
  const [preparer, setPreparer] = useState(false);
  const fichier = useRef<HTMLInputElement>(null);
  const statut = validation?.statut ?? null;
  const envoye = statut === "validee" || statut === "approuvee" || statut === "signee" ? validation : null;

  const agir = (fn: () => Promise<{ ok: boolean; error?: string | null }>, ok: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.error ?? "Échec");
      setConfirmer(null);
      toast.success(ok);
      router.refresh();
    });

  const ouvrirDoc = (id: string) => ouvrirDans(() => getDocumentUrl(id));

  function joindre(files: FileList | null) {
    const f = files?.[0];
    if (!f) return;
    const fd = new FormData();
    fd.append("file", f);
    agir(() => joindreSchemaSigne(leadId, fd), "Schéma signé enregistré — partagé dans l'espace client");
  }

  return (
    <div className="space-y-2 border-t border-border pt-3">
      <div className="text-eyebrow flex items-center gap-1.5 text-muted-foreground">
        <ClipboardCheck className="size-3.5" /> Schéma de production (2ᵉ signature)
      </div>

      {sansSchema ? (
        <p className="flex items-start gap-1.5 rounded border border-red-300 bg-red-50 px-2 py-1.5 text-xs font-semibold text-red-800">
          <AlertTriangle className="mt-px size-3.5 shrink-0" /> {sansSchema}
        </p>
      ) : null}

      {!envoye && preparer && edition ? (
        <div className="rounded-lg border border-sky-300 bg-white p-3">
          <Configurateur
            jeton=""
            initiale={edition.initiale}
            options={edition.options}
            documents={[]}
            conseiller={null}
            photosActives={false}
            adv={{
              mode: "preparer",
              detailsInitiaux:
                edition.detailsInitiaux ??
                { ...DETAILS_VIDES, coteMaison: edition.initiale.pose === "adossee" ? "back" : null },
              onAnnuler: () => setPreparer(false),
              onEnregistrer: async (c, d) => {
                const r = await preparerSchema(leadId, c, d);
                if (r.ok) {
                  setPreparer(false);
                  toast.success("Plan technique enregistré — le client le retrouve pré-rempli");
                  router.refresh();
                }
                return r;
              },
            }}
          />
        </div>
      ) : !envoye ? (
        <div className="space-y-2">
          {ouverte ? (
            <p className="text-xs text-muted-foreground">
              <span className="font-semibold text-amber-700">En attente du client.</span> Son espace lui
              propose de vérifier son plan (pré-rempli{validation?.prepareAt ? " avec le plan préparé par l'équipe" : " depuis le devis signé et le métré"}),
              avec son devis, le relevé et les photos de la visite en référence, puis de l&apos;envoyer.
              Partage-lui le lien de l&apos;espace client.
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              <span className="font-semibold text-foreground">Après la visite de métré.</span> Le
              configurateur s&apos;ouvrira dans l&apos;espace client dès que le métré sera enregistré
              (bloc Chantier ou pilule « Métré »).
            </p>
          )}
          {validation?.prepareAt && validation.schema ? (
            <div className="space-y-1.5 rounded-lg border border-sky-200 bg-sky-50/50 p-2">
              <p className="text-xs font-semibold text-sky-900">
                Plan préparé par {validation.prepareParNom ?? "l'équipe"} le {formatHorodatage(validation.prepareAt)}
              </p>
              <SchemaSVG
                config={validation.schema.config as ConfigClient}
                coteMaison={validation.schema.config.pose === "adossee" ? (validation.details?.coteMaison ?? null) : null}
                nom={(id) => (id ? (libellesOptions[id] ?? id) : null)}
              />
              <ul className="space-y-0.5 text-xs">
                {[...validation.schema.resume, ...(validation.details ? resumeDetails(validation.details) : [])].map((l) => (
                  <li key={l}>· {l}</li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-1.5">
            {edition ? (
              <button type="button" className={BTN_PRIMAIRE} onClick={() => setPreparer(true)} disabled={pending}>
                <Pencil className="size-3.5" />
                {validation?.prepareAt ? "Modifier le plan technique" : "Préparer le plan technique"}
              </button>
            ) : null}
            {!ouverte ? (
              <button type="button" className={BTN} onClick={() => agir(() => demanderValidation(leadId), "Validation ouverte dans l'espace client")} disabled={pending}>
                <Send className="size-3.5" /> Ouvrir la validation maintenant
              </button>
            ) : null}
          </div>
          {edition && !validation?.prepareAt ? (
            <p className="text-[11px] text-muted-foreground">
              Préparer le plan l&apos;ouvre aussi au client, pré-rempli avec ta version.
            </p>
          ) : null}
          {signature.actif ? (
            <>
              {/* Circuit direct : schéma du constructeur → la cliente vérifie tout et signe. */}
              <SchemaFabricant leadId={leadId} fabricant={fabricant} />
              <EnvoiSignatureDocage
                leadId={leadId}
                signature={signature}
                fabricant={fabricant}
                clientEmail={clientEmail}
                clientMobile={clientMobile}
              />
            </>
          ) : null}
        </div>
      ) : (
        <>
          {/* Bandeau d'état */}
          {statut === "validee" ? (
            <p className="flex items-center gap-1.5 text-sm font-semibold text-amber-700">
              <AlertTriangle className="size-4" /> À vérifier — envoyé par le client le {formatHorodatage(envoye.reponduAt)}
            </p>
          ) : statut === "approuvee" ? (
            <p className="flex items-center gap-1.5 text-sm font-semibold text-blue-700">
              <FileSignature className="size-4" /> En signature — approuvé le {formatHorodatage(envoye.approuveeAt)}
            </p>
          ) : (
            <p className="flex items-center gap-1.5 text-sm font-semibold text-emerald-700">
              <CheckCircle2 className="size-4" /> Signé par le client — joint le {formatHorodatage(envoye.signeeAt)}
            </p>
          )}
          {envoye.corrigeAt ? (
            <p className="text-[11px] text-muted-foreground">Corrigé par l&apos;équipe le {formatHorodatage(envoye.corrigeAt)}</p>
          ) : null}

          {corriger && edition && envoye.schema ? (
            <div className="rounded-lg border border-amber-300 bg-white p-3">
              <Configurateur
                jeton=""
                initiale={envoye.schema.config as ConfigClient}
                options={edition.options}
                documents={[]}
                conseiller={null}
                photosActives={false}
                adv={{
                  detailsInitiaux: envoye.details ?? {
                    coteMaison: null,
                    ouvertureLames: null,
                    sol: null,
                    solPrecision: null,
                    hauteurDispoMm: null,
                    photos: [],
                  },
                  onAnnuler: () => setCorriger(false),
                  onEnregistrer: async (c, d) => {
                    const r = await corrigerSchema(leadId, c, d);
                    if (r.ok) {
                      setCorriger(false);
                      toast.success("Schéma corrigé");
                      router.refresh();
                    }
                    return r;
                  },
                }}
              />
            </div>
          ) : (
            <>
              {envoye.schema ? (
                <>
                  <div className="rounded-lg border border-border bg-slate-50 p-2">
                    <SchemaSVG
                      config={envoye.schema.config as ConfigClient}
                      coteMaison={envoye.schema.config.pose === "adossee" ? (envoye.details?.coteMaison ?? null) : null}
                      nom={(id) => (id ? (libellesOptions[id] ?? id) : null)}
                    />
                  </div>
                  <ul className="space-y-0.5 text-xs">
                    {envoye.schema.resume.map((l) => (
                      <li key={l}>{l}</li>
                    ))}
                  </ul>
                  {envoye.schema.ecarts.length ? (
                    <div className="rounded border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
                      <p className="flex items-center gap-1 font-semibold">
                        <AlertTriangle className="size-3.5" /> {envoye.schema.ecarts.length} écart
                        {envoye.schema.ecarts.length > 1 ? "s" : ""} avec le devis / métré
                      </p>
                      <ul className="mt-0.5 space-y-0.5">
                        {envoye.schema.ecarts.map((e) => (
                          <li key={e}>· {e}</li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <p className="text-xs text-emerald-700">Conforme au devis signé.</p>
                  )}
                </>
              ) : null}
              {envoye.details && resumeDetails(envoye.details).length ? (
                <div className="rounded bg-slate-50 px-2 py-1.5 text-xs">
                  <p className="font-semibold">Précisions du client</p>
                  <ul className="mt-0.5 space-y-0.5">
                    {resumeDetails(envoye.details).map((l) => (
                      <li key={l}>· {l}</li>
                    ))}
                  </ul>
                  {envoye.details.photos.length ? (
                    <p className="mt-1 text-muted-foreground">Photos : bloc Documents (« Photo client — … »).</p>
                  ) : null}
                </div>
              ) : null}
            </>
          )}

          {/* Actions selon l'étape */}
          {statut === "validee" && !corriger ? (
            <div className="flex flex-wrap gap-1.5">
              {edition && envoye.schema ? (
                <button type="button" className={BTN} onClick={() => setCorriger(true)} disabled={pending}>
                  <Pencil className="size-3.5" /> Corriger
                </button>
              ) : null}
              <button type="button" className={BTN_PRIMAIRE} onClick={() => setConfirmer("approuver")} disabled={pending}>
                {pending ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCircle2 className="size-3.5" />}
                Vérifié : générer le PDF à signer
              </button>
            </div>
          ) : null}

          {(statut === "validee" || statut === "approuvee") && signature.actif && !corriger ? (
            <SchemaFabricant leadId={leadId} fabricant={fabricant} />
          ) : null}

          {statut === "approuvee" && signature.actif ? (
            <>
              <EnvoiSignatureDocage
                leadId={leadId}
                signature={signature}
                fabricant={fabricant}
                clientEmail={clientEmail}
                clientMobile={clientMobile}
              />
              <div className="flex flex-wrap gap-1.5">
                {envoye.pdfDocumentId ? (
                  <button type="button" className={BTN} onClick={() => ouvrirDoc(envoye.pdfDocumentId!)}>
                    <FileText className="size-3.5" /> PDF à signer
                  </button>
                ) : null}
                <button type="button" className={BTN} onClick={() => fichier.current?.click()} disabled={pending}>
                  <Upload className="size-3.5" /> Joindre un PDF signé à la main
                </button>
                <input
                  ref={fichier}
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) => {
                    joindre(e.target.files);
                    e.target.value = "";
                  }}
                />
                {signature.statut !== "en_cours" ? (
                  <button type="button" className={BTN} onClick={() => setConfirmer("revenir")} disabled={pending}>
                    <Undo2 className="size-3.5" /> Revenir à la vérification
                  </button>
                ) : null}
              </div>
            </>
          ) : statut === "approuvee" ? (
            <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50/60 p-2.5 text-xs">
              <p className="font-semibold text-blue-900">Envoyer en signature électronique (Google) :</p>
              <ol className="list-decimal space-y-0.5 pl-4 text-blue-950">
                <li>Télécharge le PDF à signer ci-dessous.</li>
                <li>
                  Dépose-le dans Google Drive, ouvre-le → <b>Demander une signature électronique</b>.
                </li>
                <li>Place le champ « Signature » dans le cadre prévu, en bas du document.</li>
                <li>
                  Signataire : <b>{clientEmail ?? "email du client (absent de la fiche !)"}</b> → Envoyer.
                </li>
                <li>Une fois signé, télécharge le PDF signé depuis Drive et joins-le ici.</li>
              </ol>
              <div className="flex flex-wrap gap-1.5">
                {envoye.pdfDocumentId ? (
                  <button type="button" className={BTN} onClick={() => ouvrirDoc(envoye.pdfDocumentId!)}>
                    <FileText className="size-3.5" /> PDF à signer
                  </button>
                ) : null}
                <a href="https://drive.google.com/drive/my-drive" target="_blank" rel="noopener noreferrer" className={BTN}>
                  <ExternalLink className="size-3.5" /> Ouvrir Google Drive
                </a>
                <button type="button" className={BTN_PRIMAIRE} onClick={() => fichier.current?.click()} disabled={pending}>
                  {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />}
                  Joindre le schéma signé
                </button>
                <input
                  ref={fichier}
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) => {
                    joindre(e.target.files);
                    e.target.value = "";
                  }}
                />
                <button type="button" className={BTN} onClick={() => setConfirmer("revenir")} disabled={pending}>
                  <Undo2 className="size-3.5" /> Revenir à la vérification
                </button>
              </div>
            </div>
          ) : null}

          {statut === "signee" && envoye.signeeDocumentId ? (
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={BTN} onClick={() => ouvrirDoc(envoye.signeeDocumentId!)}>
                <FileSignature className="size-3.5" /> Schéma signé (PDF)
              </button>
              {envoye.preuveDocumentId ? (
                <button type="button" className={BTN} onClick={() => ouvrirDoc(envoye.preuveDocumentId!)}>
                  <FileText className="size-3.5" /> Preuve de signature
                </button>
              ) : null}
            </div>
          ) : null}

          {envoye.ip ? (
            <p className="text-[11px] text-muted-foreground">Envoi du client depuis l&apos;adresse IP {envoye.ip}</p>
          ) : null}
          {!corriger ? (
            <button type="button" className={BTN} onClick={() => setConfirmer("rouvrir")} disabled={pending}>
              <RotateCcw className="size-3.5" /> Rouvrir la configuration au client
            </button>
          ) : null}
        </>
      )}

      <ConfirmDialog
        open={confirmer === "rouvrir"}
        titre="Rouvrir la configuration du client ?"
        description={
          statut === "signee"
            ? "Le schéma SIGNÉ sera archivé (le PDF signé reste dans les documents) : le client devra reconfigurer, puis re-signer."
            : "Le client retrouve sa dernière configuration dans son espace, à revoir et renvoyer. La version actuelle est archivée."
        }
        confirmLabel="Rouvrir"
        pending={pending}
        onConfirm={() => agir(() => rouvrirConfiguration(leadId), "Configurateur rouvert dans l'espace client")}
        onCancel={() => !pending && setConfirmer(null)}
      />
      <ConfirmDialog
        open={confirmer === "approuver"}
        titre="Schéma vérifié ?"
        description="Le PDF définitif est généré à partir de cette configuration. C'est ce document que le client signera électroniquement."
        confirmLabel="Générer le PDF"
        pending={pending}
        onConfirm={() => agir(() => approuverSchema(leadId), "PDF à signer généré")}
        onCancel={() => !pending && setConfirmer(null)}
      />
      <ConfirmDialog
        open={confirmer === "revenir"}
        titre="Annuler la signature en cours ?"
        description={
          signature.actif
            ? "Le schéma repasse « à vérifier » (corrigeable). Une signature Docage en cours est annulée."
            : "Le schéma repasse « à vérifier » (corrigeable). Si la demande de signature est déjà partie dans Google, annule-la aussi dans Drive."
        }
        confirmLabel="Revenir à la vérification"
        pending={pending}
        onConfirm={() => agir(() => revenirVerification(leadId), "Retour à la vérification")}
        onCancel={() => !pending && setConfirmer(null)}
      />
    </div>
  );
}
