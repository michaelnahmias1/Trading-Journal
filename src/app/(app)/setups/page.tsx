import { getStrategies, getTags, getTrades, getTradeTags } from "@/lib/data";
import { SetupsClient } from "./SetupsClient";

export const dynamic = "force-dynamic";

export default async function SetupsPage() {
  const [trades, strategies, tags, tradeTags] = await Promise.all([
    getTrades(),
    getStrategies(),
    getTags(),
    getTradeTags(),
  ]);
  return (
    <SetupsClient trades={trades} strategies={strategies} tags={tags} tradeTags={tradeTags} />
  );
}
