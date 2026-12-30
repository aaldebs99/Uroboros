import type { Me } from "@uroboros/contract";
import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { Menu, Plus, Search } from "lucide-react";
import { useState } from "react";

import { Brand } from "@/components/Brand";
import { AddMenu } from "@/components/AddMenu";
import { DownloadDialog } from "@/components/DownloadDialog";
import { StreamDialog } from "@/components/StreamDialog";
import { NavDrawer } from "@/components/NavDrawer";
import { SearchBar } from "@/components/SearchBar";
import { SearchPalette } from "@/search/SearchPalette";
import { SidebarNav } from "@/components/SidebarNav";
import { TabBar } from "@/components/TabBar";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { AuthGate } from "@/auth/AuthGate";
import { PublicLayout } from "@/sharing/PublicLayout";
import { UserMenu } from "@/auth/UserMenu";
import { LiveEventsProvider } from "@/downloads/LiveEvents";
import { DESKTOP_QUERY, useMediaQuery } from "@/lib/media";
import { KEEP_PLACE_WHEN_LOCKED } from "@/lib/scrollLock";
import { usePaletteShortcut } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";
import { isWatchPage } from "@/nav";
import { AskToasts } from "@/notices/AskToasts";
import { NoticesButton } from "@/notices/NoticesButton";
import { PlaybackProvider } from "@/playback/PlaybackProvider";
import { PushNudge } from "@/push/PushNudge";
import { usePushSync } from "@/push/usePushSync";
import { UploadDialog } from "@/uploads/UploadDialog";
import { UploadProvider } from "@/uploads/UploadProvider";

import { readMini, storeMini } from "./miniNav";

/**
 * The whole app sits behind sign-in: the gate shows the sign-in page until someone is. A public
 * link (`/s/<code>`) is the one exception: anyone may open it, in its own plain frame.
 */
export function RootLayout() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  if (pathname.startsWith("/s/")) {
    return (
      <PublicLayout>
        <Outlet />
      </PublicLayout>
    );
  }
  return <AuthGate>{(me) => <Shell me={me} />}</AuthGate>;
}

/**
 * The app shell, on the page color throughout. From `md` up: a 3.5rem top bar (menu, brand,
 * search, "+ Add", the bell, avatar) over the side navigation, full or mini; a watch page gives
 * the navigation's room to the player and opens it as a drawer instead. Below `md`: a slim bar
 * (menu, brand, search, "+", the bell, avatar), the navigation as a drawer that the menu opens or a
 * finger drags in from anywhere, and the bottom tabs. Ctrl+K (⌘K), or the phone's search button,
 * opens the search palette. It also mends this browser's push subscription once per launch, and in
 * the installed app offers notifications once (`PushNudge`).
 * Uploads in progress, the live event stream and the player live in the shell, so they go on while
 * the person moves around the app (the player in the mini player, docs/library.md "Mini player").
 */
function Shell({ me }: { me: Me }) {
  return (
    <LiveEventsProvider>
      <UploadProvider>
        <PlaybackProvider>
          <ShellFrame me={me} />
        </PlaybackProvider>
      </UploadProvider>
    </LiveEventsProvider>
  );
}

function ShellFrame({ me }: { me: Me }) {
  const [mini, setMini] = useState(readMini);
  const [downloading, setDownloading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [streaming, setStreaming] = useState(false);
  /** The link the Download a link dialog starts with: the palette's, or none from Add. */
  const [downloadUrl, setDownloadUrl] = useState("");
  const [searching, setSearching] = useState(false);
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const watching = isWatchPage(pathname);
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const isAdmin = me.role === "admin";
  usePushSync();
  usePaletteShortcut(searching, setSearching);
  const openDownload = () => {
    setDownloadUrl("");
    setDownloading(true);
  };
  const openUpload = () => {
    setUploading(true);
  };
  const openStream = () => {
    setStreaming(true);
  };
  return (
    <div
      className={cn(
        "page-glow min-h-dvh pt-12 pb-[calc(3.625rem+var(--mini-bar)+env(safe-area-inset-bottom)+var(--asks,0rem))] md:pt-14 md:pb-0",
        watching ? null : mini ? "md:pl-18" : "md:pl-60",
      )}
    >
      <header
        className={cn(
          "fixed inset-x-0 top-0 z-30 flex h-12 items-center gap-2 bg-background px-3 md:h-14 md:gap-4 md:px-4",
          KEEP_PLACE_WHEN_LOCKED,
        )}
      >
        <div className="flex shrink-0 items-center gap-2 md:w-52">
          {/* The menu: the drawer's button on phones, and on a watch page at every size. On a
              phone a finger also drags the drawer in from anywhere. */}
          <NavDrawer
            location={pathname}
            isAdmin={isAdmin}
            swipe={!desktop}
            triggerClassName={watching ? undefined : "md:hidden"}
          />
          {watching ? null : (
            <Button
              variant="ghost"
              size="icon"
              className="hidden md:inline-flex"
              aria-label={mini ? "Expand navigation" : "Collapse navigation"}
              aria-pressed={mini}
              onClick={() => {
                setMini(!mini);
                storeMini(!mini);
              }}
            >
              <Menu className="size-5" />
            </Button>
          )}
          <Brand home compact />
        </div>
        <div className="hidden flex-1 justify-center md:flex">
          <SearchBar />
        </div>
        <div className="ml-auto flex items-center gap-1 md:ml-0 md:gap-3">
          <Button
            variant="ghost"
            size="icon"
            className="md:hidden"
            aria-label="Open search"
            aria-haspopup="dialog"
            onClick={() => {
              setSearching(true);
            }}
          >
            <Search className="size-5" />
          </Button>
          {/* The "+ Add" pill from md up; phones add from the tab bar's centred "+" alone. */}
          {desktop ? (
            <AddMenu
              onDownload={openDownload}
              onStream={openStream}
              onUpload={openUpload}
              trigger={
                <Button variant="icon" aria-label="Add" className="h-9 rounded-full pr-4 pl-3">
                  <Plus className="size-5" aria-hidden />
                  Add
                </Button>
              }
            />
          ) : null}
          <NoticesButton />
          <UserMenu
            me={me}
            onOpenSettings={() => {
              void navigate({ to: "/settings" });
            }}
          />
        </div>
      </header>
      {watching ? null : (
        <aside
          data-side-nav={mini ? "mini" : "full"}
          className={cn(
            "fixed top-14 bottom-0 left-0 z-20 hidden bg-background md:block",
            mini ? "w-18" : "w-60",
          )}
        >
          <SidebarNav isAdmin={isAdmin} mini={mini} />
        </aside>
      )}
      {/* A watch page keeps YouTube's narrower 1.5rem margins, giving the player the room. */}
      <main className={cn("px-4 py-6", watching ? "md:p-6" : "md:px-8 md:py-8")}>
        {/* The installed app's one offer of notifications; never over the player, and not on
            Settings › Notifications, whose own button offers the same. */}
        {watching || pathname === "/settings" ? null : <PushNudge />}
        <Outlet />
      </main>
      <TabBar onDownload={openDownload} onStream={openStream} onUpload={openUpload} />
      <DownloadDialog open={downloading} onOpenChange={setDownloading} initialUrl={downloadUrl} />
      {/* Mounted only while open, so each opening starts a fresh form. */}
      {streaming ? <StreamDialog open onOpenChange={setStreaming} /> : null}
      {/* Mounted only while open, so each opening starts a fresh form. */}
      {uploading ? (
        <UploadDialog open onOpenChange={setUploading} creator={me.displayName} />
      ) : null}
      <SearchPalette
        open={searching}
        onOpenChange={setSearching}
        onChooseFormat={(url) => {
          setSearching(false);
          setDownloadUrl(url);
          setDownloading(true);
        }}
      />
      <AskToasts />
      <Toaster aboveTabBar />
    </div>
  );
}
