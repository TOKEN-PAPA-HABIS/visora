import Link from "next/link";

import { Logo } from "./logo";
import { ModeToggle } from "./mode-toggle";
import { UserMenu } from "./user-menu";

export function AppHeader({ name, email }: { name: string; email: string }) {
  return (
    <header className="flex h-11 shrink-0 items-center gap-1 border-b bg-card px-4">
      <Link
        href="/home"
        className="mr-auto rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Logo />
      </Link>
      <ModeToggle />
      <UserMenu name={name} email={email} />
    </header>
  );
}
