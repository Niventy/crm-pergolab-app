import { AppNav } from "@/components/app-nav";
import { GlobalSearch } from "@/components/global-search";
import { createClient } from "@/lib/supabase/server";
import { currentProfile } from "@/lib/current-user";
import { getMesNotifications } from "./notifications-actions";
import { compteSuiviUrgent } from "@/lib/suivi-commercial";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const [{ data: { user } }, profil, notifs] = await Promise.all([
    supabase.auth.getUser(),
    currentProfile(),
    getMesNotifications(),
  ]);
  // Pastille « Suivi » : mes devis à relancer (≥ 14 j) + acomptes non reçus.
  const suivi = await compteSuiviUrgent(profil?.id ?? null);

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <AppNav email={user?.email ?? null} role={profil?.role} notifs={notifs} suivi={suivi} />
      {children}
      <GlobalSearch />
    </div>
  );
}
