import { getProfile, getStrategies, getTags } from "@/lib/data";
import { SettingsClient } from "./SettingsClient";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const [profile, strategies, tags] = await Promise.all([
    getProfile(),
    getStrategies(),
    getTags(),
  ]);
  return <SettingsClient profile={profile} strategies={strategies} tags={tags} />;
}
