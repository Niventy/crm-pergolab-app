-- Audit sécurité du 09/12/2026 (lot 2) : FERMETURE de l'API REST Supabase
-- (PostgREST) sur le schéma public.
--
-- Le CRM n'utilise JAMAIS l'API REST : il passe par Drizzle (connexion directe,
-- rôle postgres, non concerné). Or la clé anon est publique : avec sa session,
-- n'importe quel compte connecté pouvait lire / modifier / supprimer toutes les
-- tables (dont parametres.boite_offre = jeton Google de offre@) et un membre
-- pouvait se passer admin (profiles_update_own sans restriction de colonne).
--
-- Le stockage (bucket « documents », schéma storage) n'est PAS touché.

-- 1) Politiques permissives supprimées (RLS reste activée : sans politique ni
--    droit, tout est refusé aux rôles anon / authenticated).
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

-- 2) Plus aucun droit SQL pour les rôles de l'API (double verrou avec la RLS).
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- 3) Idem pour les tables / séquences créées ENSUITE par les
--    migrations (exécutées en postgres).
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
