import { SuiviVue } from "@/app/(app)/suivi/suivi-vue";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ adv?: string }> }) {
  const { adv } = await searchParams;
  return <SuiviVue vue="encaissements" adv={adv} />;
}
