"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

// Recharge la page (données serveur) toutes les `secondes`, au plus `max` fois :
// le temps que Docage termine l'enregistrement de la signature.
export function RafraichirAuto({ secondes, max }: { secondes: number; max: number }) {
  const router = useRouter();
  const [n, setN] = useState(0);
  useEffect(() => {
    if (n >= max) return;
    const t = setTimeout(() => {
      router.refresh();
      setN((x) => x + 1);
    }, secondes * 1000);
    return () => clearTimeout(t);
  }, [n, max, secondes, router]);
  return n >= max ? (
    <p className="mt-2 pl-7 text-xs">L&apos;enregistrement prend plus de temps que prévu : rechargez la page dans une minute.</p>
  ) : null;
}
