"use client";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@visora/ui/components/dropdown-menu";
import { CalendarIcon, LogOutIcon, PackageIcon, PaletteIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";

import { UserAvatar } from "./user-avatar";

export function UserMenu({ name, email }: { name: string; email: string }) {
  const t = useTranslations("account");
  const router = useRouter();

  async function signOut() {
    const { error } = await authClient.signOut();

    if (error) {
      toast.error(t("signOutFailed"));
      return;
    }

    router.replace("/sign-in");
    router.refresh();
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("menu")}
        className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <UserAvatar name={name} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-48">
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            <p className="font-medium text-foreground">{name}</p>
            <p>{email}</p>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem render={<Link href="/brand-kit" />}>
            <PaletteIcon />
            {t("brandKit")}
          </DropdownMenuItem>
          <DropdownMenuItem render={<Link href="/media" />}>
            <PackageIcon />
            {t("products")}
          </DropdownMenuItem>
          <DropdownMenuItem render={<Link href="/calendar" />}>
            <CalendarIcon />
            {t("calendar")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={signOut}>
            <LogOutIcon />
            {t("signOut")}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
