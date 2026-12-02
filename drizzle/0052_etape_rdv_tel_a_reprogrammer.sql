-- Nouvelle étape de prospection « RDV téléphonique à reprogrammer » (cycle 1),
-- juste après « RDV Téléphonique » : le prospect n'a pas répondu à l'appel prévu.
UPDATE public.stages SET position = position + 1
WHERE position >= 5 AND NOT EXISTS (SELECT 1 FROM public.stages WHERE code = 'rdv_tel_a_reprogrammer');--> statement-breakpoint
INSERT INTO public.stages (nom, code, position, couleur, cycle, is_gagnee, is_perdue)
SELECT 'RDV téléphonique à reprogrammer', 'rdv_tel_a_reprogrammer', 5, '#d97706', 1, false, false
WHERE NOT EXISTS (SELECT 1 FROM public.stages WHERE code = 'rdv_tel_a_reprogrammer');
