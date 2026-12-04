"use client";

import { useEffect } from "react";

// Un lien #ancre (« Espace client », carte « À faire maintenant ») ouvre le
// bloc replié visé puis le fait défiler à l'écran.
export function OuvrirAncre() {
  useEffect(() => {
    const ouvrir = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (!id) return;
      const el = document.getElementById(id);
      if (!el) return;
      const details = el instanceof HTMLDetailsElement ? el : el.closest("details");
      if (details && !details.open) details.open = true;
      requestAnimationFrame(() => el.scrollIntoView({ behavior: "smooth", block: "start" }));
    };
    ouvrir();
    window.addEventListener("hashchange", ouvrir);
    // Clic répété sur la même ancre : pas de hashchange → on écoute les clics.
    const clic = (ev: MouseEvent) => {
      const a = (ev.target as HTMLElement | null)?.closest?.("a[href^='#']");
      if (a && a.getAttribute("href") === window.location.hash) ouvrir();
    };
    document.addEventListener("click", clic);
    return () => {
      window.removeEventListener("hashchange", ouvrir);
      document.removeEventListener("click", clic);
    };
  }, []);
  return null;
}
