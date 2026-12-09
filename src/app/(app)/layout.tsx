import { redirect } from "next/navigation";
import { AppNav } from "@/components/app-nav";
import { GlobalSearch } from "@/components/global-search";
import { currentProfile } from "@/lib/current-user";
import { getMesNotifications } from "./notifications-actions";
import { compteSuiviUrgent } from "@/lib/suivi-commercial";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Session sans profil actif (membre désactivé…) : dehors. /login?refus ferme
  // la session (proxy). Chaque server action revérifie (exigerUtilisateur).
  const profil = await currentProfile();
  if (!profil) redirect("/login?refus=1");

  // Pastilles : mes devis à relancer (≥ 14 j) · mes acomptes non reçus.
  const [notifs, suivi] = await Promise.all([getMesNotifications(), compteSuiviUrgent(profil.id)]);

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <AppNav email={profil.email || null} role={profil.role} notifs={notifs} badges={suivi} />
      {children}
      <GlobalSearch />
    </div>
  );
}
