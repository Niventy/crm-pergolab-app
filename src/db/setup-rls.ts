import { config } from "dotenv";
config({ path: ".env.local" });

import postgres from "postgres";

// Active la Row Level Security sur toutes les tables et FERME l'API REST
// Supabase : aucune politique, aucun droit pour anon / authenticated (audit du
// 09/12/2026, migration 0059). Le CRM passe par Drizzle (rôle postgres) ; le
// service_role contourne la RLS. Toute NOUVELLE table : l'ajouter ici.
// - profiles : lecture pour tous les membres, modification de sa propre fiche.
const SQL = `
-- RLS activée partout, AUCUNE politique, AUCUN droit pour anon / authenticated
-- (migration 0059) : l'API REST Supabase est fermée, le CRM passe par Drizzle.
alter table public.profiles enable row level security;
alter table public.stages enable row level security;
alter table public.leads enable row level security;
alter table public.notes enable row level security;
alter table public.echanges enable row level security;
alter table public.devis enable row level security;
alter table public.factures enable row level security;
alter table public.documents enable row level security;
alter table public.notifications enable row level security;
alter table public.taches enable row level security;
alter table public.produits_catalogue enable row level security;
alter table public.sur_mesure_mapping enable row level security;
alter table public.paiements enable row level security;
alter table public.options_configurateur enable row level security;
alter table public.poseurs enable row level security;
alter table public.acces_client enable row level security;
alter table public.validations_chantier enable row level security;
alter table public.parametres enable row level security;
alter table public.comptes_google enable row level security;

drop policy if exists "profiles_select_authenticated" on public.profiles;
drop policy if exists "profiles_update_own" on public.profiles;
drop policy if exists "stages_all_authenticated" on public.stages;
drop policy if exists "leads_all_authenticated" on public.leads;
drop policy if exists "notes_all_authenticated" on public.notes;
drop policy if exists "echanges_all_authenticated" on public.echanges;
drop policy if exists "devis_all_authenticated" on public.devis;
drop policy if exists "factures_all_authenticated" on public.factures;
drop policy if exists "documents_all_authenticated" on public.documents;
drop policy if exists "notifications_own" on public.notifications;
drop policy if exists "taches_own" on public.taches;
drop policy if exists "produits_catalogue_all_authenticated" on public.produits_catalogue;
drop policy if exists "sur_mesure_mapping_all_authenticated" on public.sur_mesure_mapping;
drop policy if exists "paiements_all_authenticated" on public.paiements;
drop policy if exists "options_configurateur_all_authenticated" on public.options_configurateur;
drop policy if exists "poseurs_all_authenticated" on public.poseurs;
drop policy if exists "parametres_all_authenticated" on public.parametres;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
`;

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL n'est pas défini. Renseignez .env.local.");
  }

  const client = postgres(connectionString, { prepare: false, max: 1 });

  console.log("Activation de la RLS et fermeture de l'API REST…");
  await client.unsafe(SQL);

  // Vérification : liste l'état RLS des tables du schéma public.
  const rows = await client.unsafe(`
    select c.relname as table, c.relrowsecurity as rls_enabled,
           count(p.policyname) as policies
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    left join pg_policies p on p.tablename = c.relname and p.schemaname = 'public'
    where n.nspname = 'public'
      and c.relname in ('profiles','stages','leads','notes','echanges','devis',
                        'factures','documents','notifications','taches',
                        'produits_catalogue','sur_mesure_mapping','paiements')
    group by c.relname, c.relrowsecurity
    order by c.relname;
  `);

  console.log("État RLS :");
  for (const r of rows) {
    console.log(
      `  • ${r.table}: RLS=${r.rls_enabled ? "ON" : "OFF"}, ${r.policies} politique(s)`,
    );
  }

  await client.end();
  process.exit(0);
}

main().catch((err) => {
  console.error("Erreur lors de l'activation de la RLS :", err);
  process.exit(1);
});
