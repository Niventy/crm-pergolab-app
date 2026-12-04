"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ChevronDown, Menu, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { initiales } from "@/lib/format";
import { logout } from "@/app/login/actions";
import { NotificationBell } from "@/components/notification-bell";
import type { NotifItem } from "@/app/(app)/notifications-actions";

type Item = { href: string; label: string; exact?: boolean; match?: string; badge?: number };
type Section = { cle: "prospects" | "clients"; titre: string; items: Item[] };
type Badges = { relances: number; encaissements: number };

// Navigation en 3 parties : PROSPECTS (prospection → devis) · CLIENTS (chantier →
// encaissement) · GESTION (pilotage de la boîte, menu). Le logo mène à
// « Aujourd'hui » (tâches du jour + agenda).
function buildNav(admin: boolean, badges: Badges): { sections: Section[]; gestion: Item[] } {
  return {
    sections: [
      {
        cle: "prospects",
        titre: "Prospects",
        items: [
          { href: "/kanban", label: "Kanban" },
          { href: "/devis", label: "Devis" },
          { href: "/relances", label: "Relances", badge: badges.relances },
        ],
      },
      {
        cle: "clients",
        titre: "Clients",
        items: [
          { href: "/clients", label: "Chantiers" },
          // Suivi commercial complet (devis à relancer + acomptes / soldes à encaisser).
          { href: "/suivi", label: "Suivi commercial", badge: badges.relances + badges.encaissements, match: "/suivi" },
          { href: "/planning", label: "Planning" },
        ],
      },
    ],
    gestion: [
      { href: "/dashboard", label: "Dashboard" },
      { href: "/commercial", label: "Commercial" },
      ...(admin ? [{ href: "/comptabilite", label: "Comptabilité" }] : []),
      // Liste filtrable de toutes les fiches (et corbeille admin).
      { href: "/liste", label: "Liste des fiches" },
      { href: "/encaissements", label: "Encaissements" },
      { href: "/commentaires", label: "Commentaires" },
      // Réglages (descriptions, options, catalogue, poseurs) : pour toute l'équipe.
      { href: "/reglages/sur-mesure", label: "Réglages", match: "/reglages" },
    ],
  };
}

export function AppNav({
  email,
  role,
  notifs,
  badges = { relances: 0, encaissements: 0 },
}: {
  email: string | null;
  role?: string;
  notifs: { items: NotifItem[]; unread: number };
  badges?: Badges;
}) {
  const pathname = usePathname();
  const admin = role === "admin";
  const { sections, gestion } = buildNav(admin, badges);
  const [plusOpen, setPlusOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const itemActive = (it: Item) => {
    if (it.exact) return pathname === it.href;
    const base = it.match ?? it.href;
    return pathname === base || pathname.startsWith(base + "/");
  };
  const plusActive = gestion.some(itemActive);
  // Une fiche : la partie dépend du lead (prospect / client) → aucune surbrillance.
  const sectionActive = (sec: Section) => sec.items.some(itemActive);

  // Fermer les menus à la navigation (motif « ajuster l'état pendant le rendu »)
  // et sur Échap.
  const [prevPath, setPrevPath] = useState(pathname);
  if (pathname !== prevPath) {
    setPrevPath(pathname);
    setPlusOpen(false);
    setMobileOpen(false);
  }
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setPlusOpen(false);
        setMobileOpen(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const lien = (it: Item, mobile = false) => (
    <Link
      key={it.href}
      href={it.href}
      className={cn(
        mobile
          ? "block rounded-md px-3 py-2 text-sm font-semibold"
          : "relative whitespace-nowrap rounded-md px-2 py-1.5 text-xs font-semibold uppercase tracking-wide transition-colors xl:px-2.5",
        itemActive(it)
          ? mobile
            ? "bg-primary/10 text-primary"
            : "text-primary"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      {it.label}
      {it.badge ? (
        <span className="ml-1 inline-flex min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-4 text-white">
          {it.badge > 99 ? "99+" : it.badge}
        </span>
      ) : null}
      {!mobile && itemActive(it) ? (
        <span className="absolute inset-x-2 -bottom-[11px] h-0.5 rounded-full bg-brand" />
      ) : null}
    </Link>
  );

  return (
    <header className="relative flex items-center justify-between border-b bg-white px-4 py-2.5 sm:px-6">
      <div className="flex min-w-0 items-center gap-4 lg:gap-6">
        {/* Menu mobile */}
        <button
          type="button"
          onClick={() => setMobileOpen((o) => !o)}
          className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground lg:hidden"
          aria-label="Menu"
          aria-expanded={mobileOpen}
        >
          {mobileOpen ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>

        <Link href="/aujourdhui" className="flex shrink-0 items-center gap-2" title="Aujourd'hui : mes tâches et mon agenda">
          {/* eslint-disable-next-line @next/next/no-img-element -- logo statique, déjà dimensionné */}
          <img src="/logo-pergolab-horizontal.png" alt="Pergolab" width={593} height={96} className="h-6 w-auto" />
          <span className="rounded bg-brand px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-brand-foreground">
            CRM
          </span>
        </Link>

        {/* Desktop : 3 parties */}
        <nav className="hidden items-center gap-3 lg:flex xl:gap-5">
          {sections.map((sec) => (
            <div
              key={sec.cle}
              className={cn(
                "flex items-center gap-0.5 rounded-lg border-2 px-1 py-0.5 transition-colors",
                sectionActive(sec) ? "border-primary bg-primary/[0.06]" : "border-transparent",
              )}
            >
              <span
                className={cn(
                  "mr-1 rounded-md px-2 py-1 text-[10px] font-bold uppercase tracking-[0.12em]",
                  sectionActive(sec) ? "bg-primary text-primary-foreground" : "bg-primary/10 text-primary",
                )}
              >
                {sec.titre}
              </span>
              {sec.items.map((it) => lien(it))}
            </div>
          ))}
          <div className="relative">
            <button
              type="button"
              onClick={() => setPlusOpen((o) => !o)}
              className={cn(
                "flex items-center gap-1 rounded-md border-2 border-transparent px-2 py-1 text-[10px] font-bold uppercase tracking-[0.12em] transition-colors",
                plusActive ? "border-primary bg-primary text-primary-foreground" : "bg-primary/10 text-primary hover:bg-primary/15",
                plusOpen && !plusActive && "bg-primary/20",
              )}
              aria-expanded={plusOpen}
            >
              Gestion
              {plusActive ? <span className="font-semibold normal-case tracking-normal">· {gestion.find(itemActive)?.label}</span> : null}
              <ChevronDown className={cn("size-3 transition-transform", plusOpen && "rotate-180")} />
            </button>
            {plusOpen ? (
              <div className="absolute left-0 top-full z-50 mt-2 min-w-48 rounded-lg border border-border bg-white p-1 shadow-lg">
                {gestion.map((it) => (
                  <Link
                    key={it.href}
                    href={it.href}
                    className={cn(
                      "block rounded-md px-3 py-1.5 text-sm transition-colors",
                      itemActive(it) ? "bg-primary/10 font-semibold text-primary" : "text-foreground hover:bg-muted",
                    )}
                  >
                    {it.label}
                  </Link>
                ))}
              </div>
            ) : null}
          </div>
        </nav>
      </div>

      <div className="flex items-center gap-2 sm:gap-3">
        <NotificationBell initial={notifs} />
        <span
          className={cn(
            "hidden rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide sm:inline",
            admin
              ? "bg-primary text-primary-foreground"
              : "bg-muted text-muted-foreground",
          )}
          title={
            admin
              ? "Admin — accès aux marges, coûts et comptabilité"
              : "ADV — accès commercial"
          }
        >
          {admin ? "Admin" : "ADV"}
        </span>
        <span
          className="flex size-7 items-center justify-center rounded-full bg-primary/10 text-xs font-medium text-primary"
          title={email ?? undefined}
        >
          {initiales(email?.split("@")[0])}
        </span>
        <form action={logout} className="hidden sm:block">
          <Button type="submit" variant="outline" size="sm">
            Déconnexion
          </Button>
        </form>
      </div>

      {/* Panneau mobile */}
      {mobileOpen ? (
        <div className="absolute inset-x-0 top-full z-50 border-b border-border bg-white p-3 shadow-lg lg:hidden">
          <Link href="/aujourdhui" className="mb-2 block rounded-md bg-brand/15 px-3 py-2 text-sm font-semibold text-primary">
            Aujourd&apos;hui
          </Link>
          {[...sections, { cle: "gestion", titre: "Gestion", items: gestion }].map((sec) => (
            <div key={sec.cle} className="mb-2">
              <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-[0.12em] text-primary">{sec.titre}</p>
              <nav className="grid grid-cols-2 gap-1">{sec.items.map((it) => lien(it, true))}</nav>
            </div>
          ))}
          <div className="mt-3 flex items-center justify-between border-t border-border pt-3 text-xs text-muted-foreground">
            <span>
              {email} · {admin ? "Admin" : "ADV"}
            </span>
            <form action={logout}>
              <Button type="submit" variant="outline" size="sm">
                Déconnexion
              </Button>
            </form>
          </div>
        </div>
      ) : null}

      {/* Overlay de fermeture au clic extérieur */}
      {plusOpen || mobileOpen ? (
        <button
          type="button"
          aria-hidden
          tabIndex={-1}
          onClick={() => {
            setPlusOpen(false);
            setMobileOpen(false);
          }}
          className="fixed inset-0 z-40 cursor-default"
        />
      ) : null}
    </header>
  );
}
