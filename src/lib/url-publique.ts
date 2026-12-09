// Adresse publique du CRM pour les liens envoyés aux CLIENTS (emails espace
// client, signature, retour Docage). SERVEUR UNIQUEMENT.
//
// Priorité à NEXT_PUBLIC_APP_URL (domaine à nous, ex. https://espace.pergolab.fr) :
// les filtres anti-spam (SFR, Orange…) rejettent les emails contenant des liens
// *.vercel.app. Sinon : l'hôte de la requête en cours (dev local, aperçus).

export function urlPubliqueConfiguree(): string | null {
  const u = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "");
  return u || null;
}

/** `hote` / `proto` = en-têtes de la requête, utilisés seulement en repli. */
export function urlPublique(hote: string | null, proto: string | null): string | null {
  const conf = urlPubliqueConfiguree();
  if (conf) return conf;
  if (!hote) return null;
  return `${proto ?? (hote.startsWith("localhost") ? "http" : "https")}://${hote}`;
}
