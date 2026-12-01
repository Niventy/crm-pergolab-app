"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Mail, Unplug } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { deconnecterGoogle, testerGoogle } from "./actions";

export type LigneGoogle = {
  userId: string;
  membre: string;
  login: string | null;
  email: string | null;
  connecteLe: string | null;
  agenda: boolean;
  drive: boolean;
  moi: boolean;
};

export function GoogleClient({ lignes, oauth, admin }: { lignes: LigneGoogle[]; oauth: boolean; admin: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [aDeconnecter, setADeconnecter] = useState<LigneGoogle | null>(null);

  const tester = () =>
    start(async () => {
      const r = await testerGoogle();
      if (r.ok) toast.success(`Email de test envoyé à ${r.to}`);
      else toast.error(r.error);
    });

  return (
    <div className="space-y-3">
      {!oauth ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          L&apos;application Google n&apos;est pas configurée sur le serveur : les boutons de connexion
          sont désactivés.
        </p>
      ) : null}
      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        {lignes.map((l) => (
          <li key={l.userId} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">
                {l.membre}{" "}
                {l.moi ? <span className="text-xs font-normal text-muted-foreground">(toi)</span> : null}
              </p>
              <p className="text-xs text-muted-foreground">Connexion CRM : {l.login ?? "—"}</p>
              {l.email ? (
                <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-emerald-700">
                  <Check className="size-4" /> {l.email}
                  <span className="text-xs text-muted-foreground">
                    · Gmail{l.agenda ? " · Agenda" : ""}
                    {l.drive ? " · Drive" : ""} · connectée le {l.connecteLe}
                  </span>
                </p>
              ) : (
                <p className="mt-1 text-sm text-muted-foreground">Aucune boîte connectée</p>
              )}
            </div>
            {l.moi ? (
              <div className="flex flex-wrap gap-2">
                {l.email ? (
                  <button
                    type="button"
                    onClick={tester}
                    disabled={pending}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm font-semibold hover:bg-muted disabled:opacity-50"
                  >
                    {pending ? <Loader2 className="size-4 animate-spin" /> : <Mail className="size-4" />}{" "}
                    M&apos;envoyer un test
                  </button>
                ) : null}
                <a
                  href={oauth ? "/api/google/connect" : undefined}
                  aria-disabled={!oauth}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-brand-foreground aria-disabled:pointer-events-none aria-disabled:opacity-50"
                >
                  {l.email ? "Reconnecter" : "Connecter ma boîte Google"}
                </a>
              </div>
            ) : null}
            {l.email && (l.moi || admin) ? (
              <button
                type="button"
                onClick={() => setADeconnecter(l)}
                className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm text-muted-foreground hover:text-red-700"
              >
                <Unplug className="size-4" /> Déconnecter
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        Chacun se connecte depuis SON compte CRM : la boîte est rattachée à la personne connectée.
      </p>
      <ConfirmDialog
        open={!!aDeconnecter}
        titre={`Déconnecter la boîte ${aDeconnecter?.email ?? ""} ?`}
        description="Le CRM n'enverra plus d'emails depuis cette boîte et n'utilisera plus son agenda, jusqu'à la prochaine connexion."
        confirmLabel="Déconnecter"
        danger
        pending={pending}
        onCancel={() => setADeconnecter(null)}
        onConfirm={() =>
          start(async () => {
            if (!aDeconnecter) return;
            const r = await deconnecterGoogle(aDeconnecter.userId);
            setADeconnecter(null);
            if (r.ok) router.refresh();
            else toast.error(r.error);
          })
        }
      />
    </div>
  );
}
