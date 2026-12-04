import { AlertCircle, ArrowRight, CheckCircle2, Clock, Circle } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AFaire, Ton } from "@/lib/fiche-disposition";

const TON: Record<Ton, { Icon: typeof Circle; cls: string; icone: string }> = {
  urgent: { Icon: AlertCircle, cls: "border-red-200 bg-red-50/70", icone: "text-red-600" },
  normal: { Icon: Circle, cls: "border-border bg-muted/30", icone: "text-primary" },
  attente: { Icon: Clock, cls: "border-blue-200 bg-blue-50/50", icone: "text-blue-600" },
  ok: { Icon: CheckCircle2, cls: "border-emerald-200 bg-emerald-50/60", icone: "text-emerald-600" },
};

/** Carte « À faire maintenant » : 1 à 4 actions déduites de l'étape (`dispositionFiche`). */
export function AFaireMaintenant({ items }: { items: AFaire[] }) {
  if (!items.length) return null;
  return (
    <section className="rounded-xl bg-card p-3 ring-1 ring-foreground/10">
      <h2 className="text-eyebrow mb-2 px-1 text-muted-foreground">À faire maintenant</h2>
      <ul className="grid gap-2 sm:grid-cols-2">
        {items.map((it, i) => {
          const t = TON[it.ton];
          const contenu = (
            <>
              <t.Icon className={cn("mt-0.5 size-4 shrink-0", t.icone)} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-foreground">{it.titre}</span>
                {it.detail ? <span className="block text-xs text-muted-foreground">{it.detail}</span> : null}
              </span>
              {it.href ? (
                <span className="inline-flex shrink-0 items-center gap-1 self-center text-xs font-semibold text-primary">
                  {it.action ?? "Voir"} <ArrowRight className="size-3.5" aria-hidden />
                </span>
              ) : null}
            </>
          );
          const cls = cn("flex h-full items-start gap-2.5 rounded-lg border px-3 py-2", t.cls);
          return (
            <li key={i} className={items.length % 2 === 1 && i === items.length - 1 ? "sm:col-span-2" : undefined}>
              {it.href ? (
                <a href={it.href} className={cn(cls, "transition-colors hover:brightness-[0.98]")}>
                  {contenu}
                </a>
              ) : (
                <div className={cls}>{contenu}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
