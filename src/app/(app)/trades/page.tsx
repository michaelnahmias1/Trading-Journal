import { getProfile, getStrategies, getTags, getTradeCloses, getTrades, getTradeTags } from "@/lib/data";
import { TradesClient } from "./TradesClient";

export const dynamic = "force-dynamic";

export default async function TradesPage() {
  const [trades, strategies, profile, closes, tags, tradeTags] = await Promise.all([
    getTrades(),
    getStrategies(),
    getProfile(),
    getTradeCloses(),
    getTags(),
    getTradeTags(),
  ]);

  return (
    <TradesClient
      trades={trades}
      strategies={strategies}
      defaultCommission={profile?.default_commission ?? 0}
      closes={closes}
      tags={tags}
      tradeTags={tradeTags}
    />
  );
}
