"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { logActivite } from "../leads/[id]/actions";

// « Relancé » : journalise la relance sur la fiche (compteur +1) et programme la
// suivante dans 7 jours — la carte passe « à jour » jusque-là.
export function RelanceButton({ leadId, label }: { leadId: string; label: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const d = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
          await logActivite(leadId, "relance", { label, nextRelanceDate: d });
          toast.success("Relance notée · prochaine dans 7 jours");
          router.refresh();
        })
      }
      className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-semibold hover:bg-muted disabled:opacity-50"
    >
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} Relancé
    </button>
  );
}
