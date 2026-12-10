"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { BellRing, ExternalLink, FileText, ImageUp, Loader2, Mail, RefreshCw, Send, XCircle } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { formatHorodatage } from "@/lib/format";
import { ouvrirDans } from "@/lib/ouvrir-dans";
import { SENS_LAMES } from "@/lib/schema-production";
import { getDocumentUrl } from "./documents-actions";
import {
  annulerSignatureDocage,
  deposerSchemaFabricant,
  envoyerSignatureDocage,
  relancerSignatureDocage,
  renvoyerEmailSignatureDocage,
  verifierSignatureDocage,
} from "./signature-actions";

export type SchemaFabricantDTO = { id: string; nom: string; deposeLe: string } | null;

export type SignatureDocageDTO = {
  actif: boolean; // Docage configuré
  test: boolean; // DOCAGE_TEST=1 : parcours sans valeur juridique
  statut: string | null; // en_cours | signe | refuse | expire | annule | erreur
  envoyeLe: string | null;
  integre: boolean; // signature en cours DANS l'espace client (iframe, email Pergolab)
  codePar: string | null; // canal du code réellement utilisé (sms | email)
  integrePossible: boolean; // une boîte Gmail d'envoi est connectée → mode intégré
  espaceLien: string | null; // /espace/<jeton> (aperçu comme le client)
  documents: { id: string; nom: string; partage: string }[]; // joignables à l'envoi
  lames: boolean; // pergola à lames : sens des lames exigé sur le document
  sensLames: string | null; // déjà connu (précisions du client / plan préparé)
};

const BTN =
  "inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-50";
const BTN_PRIMAIRE =
  "inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50";

const ECHEC: Record<string, string> = {
  refuse: "Le client a REFUSÉ de signer.",
  expire: "La demande a expiré sans signature.",
  annule: "La demande de signature a été annulée.",
  erreur: "Docage signale une erreur sur ce parcours.",
};

/** Dépôt du schéma de production du fabricant (image), avant l'envoi en signature. */
export function SchemaFabricant({ leadId, fabricant }: { leadId: string; fabricant: SchemaFabricantDTO }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);

  function deposer(files: FileList | null) {
    const f = files?.[0];
    if (!f) return;
    const fd = new FormData();
    fd.append("file", f);
    start(async () => {
      const r = await deposerSchemaFabricant(leadId, fd);
      if (!r.ok) return void toast.error(r.error);
      toast.success("Schéma du fabricant enregistré");
      router.refresh();
    });
  }

  return (
    <div className={`rounded-lg border p-2.5 text-xs ${fabricant ? "border-emerald-200 bg-emerald-50/60" : "border-amber-300 bg-amber-50"}`}>
      <p className="font-semibold">Schéma du fabricant</p>
      <p className="mt-0.5 text-muted-foreground">
        {fabricant
          ? `Déposé le ${formatHorodatage(fabricant.deposeLe)} — présenté en grand en page 1 du document à signer.`
          : "Déposez l'image envoyée par le fabricant (PNG ou JPG) : c'est elle que le client valide en signant."}
      </p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {fabricant ? (
          <button type="button" className={BTN} onClick={() => ouvrirDans(() => getDocumentUrl(fabricant.id))}>
            <FileText className="size-3.5" /> Voir
          </button>
        ) : null}
        <button type="button" className={fabricant ? BTN : BTN_PRIMAIRE} onClick={() => input.current?.click()} disabled={pending}>
          {pending ? <Loader2 className="size-3.5 animate-spin" /> : <ImageUp className="size-3.5" />}
          {fabricant ? "Remplacer" : "Déposer le schéma du fabricant"}
        </button>
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,.png,.jpg,.jpeg"
          className="hidden"
          onChange={(e) => {
            deposer(e.target.files);
            e.target.value = "";
          }}
        />
      </div>
    </div>
  );
}

/** Envoi en signature Docage et suivi (statut « approuvee » du schéma). */
export function EnvoiSignatureDocage({
  leadId,
  signature,
  fabricant,
  clientEmail,
  clientMobile,
}: {
  leadId: string;
  signature: SignatureDocageDTO;
  fabricant: SchemaFabricantDTO;
  clientEmail: string | null;
  clientMobile: string | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [annuler, setAnnuler] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  // Documents déjà partagés : cochés d'office (ils seront rappelés dans l'email).
  const [joints, setJoints] = useState<string[]>(() => signature.documents.filter((d) => d.partage === "client").map((d) => d.id));
  const [sens, setSens] = useState<string | null>(signature.sensLames);
  const enCours = signature.statut === "en_cours";
  // En cours : canal réellement retenu (Docage refuse le SMS hors production) ;
  // avant l'envoi : SMS si mobile (repli email automatique si Docage le refuse).
  const canal =
    enCours && signature.codePar
      ? signature.codePar === "sms" && clientMobile
        ? `SMS (${clientMobile})`
        : "email"
      : clientMobile
        ? `SMS (${clientMobile})`
        : "email";

  const agir = (fn: () => Promise<{ ok: boolean; error?: string | null; message?: string; statut?: string }>, ok: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.error ?? "Échec");
      setAnnuler(false);
      setEnvoi(false);
      if (r.message?.includes("pas parti")) toast.warning(r.message);
      else toast.success(r.statut === "en_cours" ? "Pas encore signé" : (r.message ?? ok));
      router.refresh();
    });

  const bloque = !fabricant ? "Déposez d'abord le schéma du fabricant." : !clientEmail ? "Email du client absent de la fiche." : null;
  const apercu = signature.espaceLien ? (
    <a href={signature.espaceLien} target="_blank" rel="noopener noreferrer" className={BTN}>
      <ExternalLink className="size-3.5" /> Voir comme le client
    </a>
  ) : null;

  return (
    <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50/60 p-2.5 text-xs">
      {signature.test ? (
        <p className="rounded bg-amber-100 px-2 py-1 font-semibold text-amber-900">Mode TEST Docage : signature sans valeur juridique.</p>
      ) : null}
      {enCours ? (
        <>
          <p className="font-semibold text-blue-900">
            En signature depuis le {signature.envoyeLe ? formatHorodatage(signature.envoyeLe) : "—"} · {clientEmail}
          </p>
          <p className="text-blue-950">
            {signature.integre ? (
              <>
                Le client a reçu l&apos;email Pergolab et signe <b>depuis son espace client</b>, avec un code reçu par {canal}. Le PDF
                signé et la preuve arrivent ici automatiquement.
              </>
            ) : (
              <>
                Le client a reçu l&apos;invitation Docage et signe avec un code reçu par {canal}. Le PDF signé et la preuve arrivent
                ici automatiquement.
              </>
            )}
          </p>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className={BTN} disabled={pending} onClick={() => agir(() => verifierSignatureDocage(leadId), "Statut à jour")}>
              {pending ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />} Vérifier le statut
            </button>
            {signature.integre ? (
              <button type="button" className={BTN} disabled={pending} onClick={() => agir(() => renvoyerEmailSignatureDocage(leadId), "Email renvoyé")}>
                <Mail className="size-3.5" /> Renvoyer l&apos;email
              </button>
            ) : (
              <button type="button" className={BTN} disabled={pending} onClick={() => agir(() => relancerSignatureDocage(leadId), "Relance envoyée")}>
                <BellRing className="size-3.5" /> Relancer le client
              </button>
            )}
            {signature.integre ? apercu : null}
            <button type="button" className={BTN} disabled={pending} onClick={() => setAnnuler(true)}>
              <XCircle className="size-3.5" /> Annuler la signature
            </button>
          </div>
        </>
      ) : (
        <>
          {signature.statut && ECHEC[signature.statut] ? (
            <p className="rounded border border-red-300 bg-red-50 px-2 py-1 font-semibold text-red-800">{ECHEC[signature.statut]}</p>
          ) : null}
          <p className="font-semibold text-blue-900">Envoyer au client pour signature</p>
          <p className="text-blue-950">
            {signature.integrePossible ? (
              <>
                Le client reçoit un <b>email Pergolab</b>
                {clientEmail ? <> à <b>{clientEmail}</b></> : null} et signe <b>dans son espace client</b> (schéma du fabricant en page 1,
                code de confirmation par {canal}).
              </>
            ) : (
              <>
                Aucune boîte Gmail connectée : le client recevra l&apos;invitation <b>Docage</b>
                {clientEmail ? <> à <b>{clientEmail}</b></> : null} (code par {canal}). Connectez une boîte dans Réglages → Boîtes Google
                pour la signature dans l&apos;espace client.
              </>
            )}
          </p>
          <button
            type="button"
            className={BTN_PRIMAIRE}
            disabled={pending || !!bloque}
            title={bloque ?? undefined}
            onClick={() => setEnvoi(true)}
          >
            {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
            {signature.statut ? "Renvoyer pour signature" : "Envoyer au client pour signature"}
          </button>
          {bloque ? <p className="font-semibold text-amber-800">{bloque}</p> : null}
        </>
      )}
      <ConfirmDialog
        open={envoi}
        titre="Envoyer le schéma au client pour signature ?"
        description={
          signature.integrePossible
            ? `${clientEmail} reçoit l'email « Votre schéma de production Pergolab est prêt à signer » depuis votre boîte, avec le lien de son espace client. Il y relit le document et le signe (code par ${canal}).`
            : `${clientEmail} reçoit l'invitation de signature Docage (code par ${canal}).`
        }
        confirmLabel="Envoyer"
        pending={pending}
        onConfirm={() => {
          if (signature.lames && !sens) return void toast.error("Indiquez le sens des lames.");
          agir(() => envoyerSignatureDocage(leadId, joints, sens), "Envoyé");
        }}
        onCancel={() => !pending && setEnvoi(false)}
      >
        {signature.lames ? (
          <div className="mb-3 space-y-1.5 text-sm">
            <p className="font-semibold">Sens des lames (indiqué sur le document signé) :</p>
            <div className="flex flex-wrap gap-1.5">
              {SENS_LAMES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSens(s.id)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-semibold ${sens === s.id ? "border-primary bg-primary text-primary-foreground" : "border-border bg-white hover:bg-muted"}`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {signature.integrePossible && signature.documents.length ? (
          <div className="space-y-1.5 text-sm">
            <p className="font-semibold">Documents à joindre (visibles dans son espace) :</p>
            <ul className="max-h-48 space-y-1 overflow-y-auto">
              {signature.documents.map((d) => (
                <li key={d.id}>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      checked={joints.includes(d.id)}
                      onChange={(e) => setJoints((j) => (e.target.checked ? [...j, d.id] : j.filter((x) => x !== d.id)))}
                    />
                    <span className="truncate">{d.nom}</span>
                    {d.partage === "client" ? <span className="text-xs text-muted-foreground">(déjà partagé)</span> : null}
                  </label>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </ConfirmDialog>
      <ConfirmDialog
        open={annuler}
        titre="Annuler la signature en cours ?"
        description={
          signature.integre
            ? "La signature disparaît de l'espace client. Le schéma reste vérifié : vous pourrez le renvoyer."
            : "Le lien reçu par le client ne fonctionnera plus. Le schéma reste vérifié : vous pourrez le renvoyer."
        }
        confirmLabel="Annuler la signature"
        pending={pending}
        onConfirm={() => agir(() => annulerSignatureDocage(leadId), "Signature annulée")}
        onCancel={() => !pending && setAnnuler(false)}
      />
    </div>
  );
}
