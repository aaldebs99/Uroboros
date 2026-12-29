import type { Me } from "@uroboros/contract";
import { Link } from "@tanstack/react-router";
import { LogOut, Settings } from "lucide-react";

import { signOut } from "@/api/auth";
import { errorText } from "@/api/client";
import { Avatar } from "@/components/Avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { notify } from "@/components/ui/sonner";
import { forgetThisDevice } from "@/push/leave";

const ROLE_LABEL = { admin: "Admin", member: "Member" } as const satisfies Record<
  Me["role"],
  string
>;

/** The avatar's account menu: who is signed in, Settings and Sign out. */
export function UserMenu({
  me,
  onOpenSettings = () => undefined,
  navigate = (url: string) => {
    window.location.assign(url);
  },
}: {
  me: Me;
  /** Opens the Settings page (the shell passes the router's navigate). */
  onOpenSettings?: () => void;
  /** Where sign-out sends the browser; injectable for tests. */
  navigate?: (url: string) => void;
}) {
  const leave = async () => {
    try {
      await forgetThisDevice();
      const { endSessionUrl } = await signOut();
      navigate(endSessionUrl ?? "/");
    } catch (error) {
      notify.error(`Could not sign out: ${errorText(error)}`);
    }
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Account menu for ${me.displayName}`}
          className="grid size-10 place-items-center rounded-full outline-none focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45"
        >
          <Avatar name={me.displayName} className="size-8 md:size-8" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <div className="flex gap-3 px-4 pt-2 pb-3">
          <Avatar name={me.displayName} className="size-10" />
          <div className="grid min-w-0 gap-0.5">
            <p className="truncate font-medium">{me.displayName}</p>
            <p className="truncate text-xs text-muted-foreground">
              {[me.email, ROLE_LABEL[me.role]].filter(Boolean).join(" · ")}
            </p>
            <Link
              to="/account"
              className="mt-1 text-[0.8125rem] text-primary no-underline outline-none hover:underline focus-visible:underline"
            >
              Manage your account
            </Link>
          </div>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onOpenSettings}>
          <Settings aria-hidden />
          Settings
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => {
            void leave();
          }}
        >
          <LogOut aria-hidden />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
