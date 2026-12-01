"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Send, Unplug } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { activerBienvenue, apercuBienvenue, deconnecterOffre } from "./actions";

// Email de bienvenue automatique aux nouveaux prospects Meta, depuis offre@.
export function BienvenueClient({
  boite,
  actif,
  admin,
  oauth,
  sujet,
  html,
}: {
  boite: { email: string; connecteLe: string } | null;
  actif: boolean;
  admin: boolean;
  oauth: boolean;
  sujet: string;
  html: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [confirmDeco, setConfirmDeco] = useState(false);

  const basculer = () =>
    start(async () => {
      const r = await activerBienvenue(!actif);
      if (r.ok) {
        toast.success(!actif ? "Email de bienvenue activé" : "Email de bienvenue désactivé");
        router.refresh();
      } else toast.error(r.error);
    });
  const apercu = () =>
    start(async () => {
      const r = await apercuBienvenue();
      if (r.ok) toast.success(`Aperçu envoyé à ${r.to}`);
      else toast.error(r.error);
    });

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div>
        <h2 className="text-lg font-semibold">Email de bienvenue aux nouveaux prospects</h2>
        <p className="text-sm text-muted-foreground">
          Envoyé automatiquement à chaque nouveau prospect Meta, quelques secondes après son arrivée
          (pas aux re-soumissions du même contact). Les réponses arrivent dans la boîte d&apos;envoi.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border px-3 py-2">
        <div className="min-w-0 flex-1 text-sm">
          {boite ? (
            <p className="flex flex-wrap items-center gap-x-2 text-emerald-700">
              <Check className="size-4" /> Envoyé depuis <b>{boite.email}</b>
              <span className="text-xs text-muted-foreground">· connectée le {boite.connecteLe}</span>
            </p>
          ) : (
            <p className="text-muted-foreground">Boîte d&apos;envoi (offre@pergolab.fr) non connectée</p>
          )}
        </div>
        {admin ? (
          <div className="flex flex-wrap gap-2">
            <a
              href={oauth ? "/api/google/connect?boite=offre" : undefined}
              aria-disabled={!oauth}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm font-semibold hover:bg-muted aria-disabled:pointer-events-none aria-disabled:opacity-50"
            >
              {boite ? "Reconnecter" : "Connecter offre@pergolab.fr"}
            </a>
            {boite ? (
              <button
                type="button"
                onClick={() => setConfirmDeco(true)}
                className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm text-muted-foreground hover:text-red-700"
              >
                <Unplug className="size-4" /> Déconnecter
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span
          className={
            actif
              ? "rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800"
              : "rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground"
          }
        >
          {actif ? "Activé" : "Désactivé"}
        </span>
        {admin ? (
          <button
            type="button"
            onClick={basculer}
            disabled={pending || (!actif && !boite)}
            className="rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-brand-foreground disabled:opacity-50"
          >
            {actif ? "Désactiver l'envoi" : "Activer l'envoi"}
          </button>
        ) : null}
        <button
          type="button"
          onClick={apercu}
          disabled={pending || !boite}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm font-semibold hover:bg-muted disabled:opacity-50"
        >
          {pending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} M&apos;envoyer un aperçu
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-border">
        <p className="border-b border-border bg-muted/50 px-3 py-2 text-sm">
          <span className="text-muted-foreground">Objet :</span> <b>{sujet}</b>
        </p>
        <iframe title="Aperçu de l'email de bienvenue" srcDoc={html} className="h-[640px] w-full bg-white" sandbox="" />
      </div>

      <ConfirmDialog
        open={confirmDeco}
        titre="Déconnecter la boîte offre@ ?"
        description="L'email de bienvenue ne partira plus jusqu'à la prochaine connexion."
        confirmLabel="Déconnecter"
        danger
        pending={pending}
        onCancel={() => setConfirmDeco(false)}
        onConfirm={() =>
          start(async () => {
            const r = await deconnecterOffre();
            setConfirmDeco(false);
            if (r.ok) router.refresh();
            else toast.error(r.error);
          })
        }
      />
    </section>
  );
}
