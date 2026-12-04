import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

// Bloc repliable de la fiche (<details> natif : aucun JS, l'état ouvert/fermé
// survit aux rafraîchissements). Ouvert par défaut selon `dispositionFiche`.
export function Bloc({
  titre,
  compteur,
  resume,
  id,
  accent,
  ouvert = true,
  children,
}: {
  titre: string;
  compteur?: string | number | null;
  /** Rappel affiché dans l'en-tête quand le bloc est replié. */
  resume?: React.ReactNode;
  id?: string;
  accent?: boolean;
  ouvert?: boolean;
  children: React.ReactNode;
}) {
  return (
    <details
      id={id}
      open={ouvert}
      className={cn(
        "group/bloc scroll-mt-4 rounded-xl bg-card text-sm text-card-foreground ring-1 ring-foreground/10",
        accent && "border-l-4 border-l-primary",
      )}
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-4 py-3 select-none hover:bg-muted/40 [&::-webkit-details-marker]:hidden">
        <ChevronRight
          className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open/bloc:rotate-90"
          aria-hidden
        />
        <span className="text-eyebrow text-muted-foreground">{titre}</span>
        {compteur != null && compteur !== "" ? (
          <span className="rounded-full bg-primary/10 px-1.5 text-[10px] font-bold text-primary">{compteur}</span>
        ) : null}
        {resume ? (
          <span className="ml-auto min-w-0 truncate text-xs text-muted-foreground group-open/bloc:hidden">{resume}</span>
        ) : null}
      </summary>
      <div className="px-4 pb-4">{children}</div>
    </details>
  );
}
