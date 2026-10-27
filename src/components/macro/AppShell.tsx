import { Link } from "@tanstack/react-router";
import { BookOpen, ChefHat, Home, Settings, Aperture } from "lucide-react";
import type { ReactNode } from "react";
import { GuestStatusBanner } from "./GuestGate";
import { AddFoodSheet } from "./AddFoodSheet";
import { GUEST_STORAGE_COPY } from "./MacroBits";

const NAV = [
  { to: "/", label: "Home", icon: Home },
  { to: "/diary", label: "Diary", icon: BookOpen },
  { to: "/recipes", label: "Recipes", icon: ChefHat },
  { to: "/settings", label: "Settings", icon: Settings },
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background text-foreground md:flex">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-sidebar-border bg-sidebar p-5 md:flex">
        <Brand />
        <nav aria-label="Main" className="mt-8 flex flex-col gap-1">
          {NAV.map(({ to, label, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              activeOptions={{ exact: to === "/" }}
              className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground data-[status=active]:bg-accent data-[status=active]:text-accent-foreground"
            >
              <Icon className="h-5 w-5" aria-hidden />
              {label}
            </Link>
          ))}
        </nav>
        <p className="mt-auto rounded-xl border border-border p-3 text-xs text-muted-foreground">
          {GUEST_STORAGE_COPY}
        </p>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="flex items-center justify-between border-b border-border px-4 py-3 md:hidden">
          <Brand />
          <span className="rounded-full bg-secondary px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">
            Guest
          </span>
        </header>
        <GuestStatusBanner />
        <main className="mx-auto w-full max-w-5xl px-4 pb-28 pt-5 sm:px-6 md:pb-10 md:pt-8">
          {children}
        </main>
      </div>

      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t border-border bg-sidebar/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        {NAV.map(({ to, label, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            activeOptions={{ exact: to === "/" }}
            className="flex flex-col items-center gap-1 py-2.5 text-[11px] font-semibold text-muted-foreground data-[status=active]:text-primary"
          >
            <Icon className="h-5 w-5" aria-hidden />
            {label}
          </Link>
        ))}
      </nav>
      <AddFoodSheet />
    </div>
  );
}

function Brand() {
  return (
    <Link to="/" className="flex items-center gap-2 rounded-lg">
      <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary text-primary-foreground">
        <Aperture className="h-5 w-5" aria-hidden />
      </span>
      <span className="font-display text-lg font-bold tracking-tight">MacroLens</span>
    </Link>
  );
}
