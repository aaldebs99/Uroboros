import { useInfo } from "@/api/client";
import { RouteTabs } from "@/components/ui/route-tabs";
import { libraryViews } from "@/nav";

/**
 * The library's views as underlined tabs, on phones only: from `md` up they are rows under
 * Library in the side navigation. Clips shows while the server has clips on.
 */
export function ViewTabs() {
  const clips = useInfo().data?.clips === true;
  return <RouteTabs label="Library views" tabs={libraryViews(clips)} phoneOnly />;
}
