import * as React from "react";
import {
  Link,
  Outlet,
  createRootRouteWithContext,
  HeadContent,
  Scripts,
  useLocation,
} from "@tanstack/react-router";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Toaster } from "@/components/ui/sonner";
import { type Lang } from "@/i18n";
import { I18nProvider } from "@/i18n/I18nProvider";
import { fetchSettings } from "@/lib/finance";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { AuthProvider } from "@/lib/AuthProvider";
import { AuthPage } from "@/components/AuthPage";
import { ThemeApplier, type ThemeMode } from "@/lib/theme";
import { LinkIdentityPrompt } from "@/components/LinkIdentityPrompt";
import { WalkthroughTour } from "@/components/onboarding/WalkthroughTour";
import { DevEnvBanner } from "@/components/DevEnvBanner";
import { IS_DEV_ENV } from "@/lib/env";

import appCss from "../styles.css?url";

interface RouterContext {
  queryClient: QueryClient;
}

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function RootShell({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  return (
    <QueryClientProvider client={queryClient}>
      <DevEnvBanner />
      <AuthProvider>
        <AuthGate>
          <I18nGate>
            <Outlet />
          </I18nGate>
        </AuthGate>
        <Toaster />
      </AuthProvider>
    </QueryClientProvider>
  );
}

function AuthGate({ children }: { children: React.ReactNode }) {
  const { session, loading } = useAuth();
  const loc = useLocation();
  if (loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
        <Loader2 className="h-8 w-8 animate-spin text-primary" aria-hidden="true" />
        <span>{"Cashflow"}</span>
      </div>
    );
  }
  if (!session) {
    // Allow the privacy/GDPR page without a session, so the sign-up GDPR link works.
    if (loc.pathname.startsWith("/privacy")) {
      return (
        <I18nProvider lang="de" setLang={async () => {}}>
          <main className="mx-auto max-w-3xl px-4 py-8">{children}</main>
        </I18nProvider>
      );
    }
    // AuthPage uses useI18n, so wrap it in a minimal i18n provider with no settings fetch.
    return (
      <I18nProvider lang="de" setLang={async () => {}}>
        <AuthPage />
      </I18nProvider>
    );
  }
  // Keyed, so nothing on screen survives a change of user.
  return <React.Fragment key={session.user.id}>{children}</React.Fragment>;
}

function I18nGate({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient();
  const settingsQ = useQuery({ queryKey: ["settings"], queryFn: fetchSettings });
  const lang = ((settingsQ.data?.language as Lang | undefined) ?? "de") as Lang;
  const theme = ((settingsQ.data?.theme as ThemeMode | undefined) ?? "system") as ThemeMode;
  const setLang = React.useCallback(
    async (l: Lang) => {
      if (!settingsQ.data) return;
      const { error } = await supabase
        .from("settings")
        .update({ language: l })
        .eq("id", settingsQ.data.id);
      if (error) return;
      qc.invalidateQueries({ queryKey: ["settings"] });
    },
    [qc, settingsQ.data],
  );
  return (
    <I18nProvider lang={lang} setLang={setLang}>
      <ThemeApplier mode={theme} />
      {children}
      <LinkIdentityPrompt />
      <WalkthroughTour />
    </I18nProvider>
  );
}

export const Route = createRootRouteWithContext<RouterContext>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: IS_DEV_ENV ? "DEV · Cashflow" : "Cashflow — Personal Finance" },
      {
        name: "description",
        content: "Track daily cash flow, envelope budgets, and credit-card liabilities.",
      },
      { property: "og:title", content: "Cashflow — Personal Finance" },
      { name: "twitter:title", content: "Cashflow — Personal Finance" },
      {
        property: "og:description",
        content: "Track daily cash flow, envelope budgets, and credit-card liabilities.",
      },
      {
        name: "twitter:description",
        content: "Track daily cash flow, envelope budgets, and credit-card liabilities.",
      },
      // No og:image. The one that used to sit here was a Lovable preview
      // screenshot on a bucket we do not control — an outdated picture of a
      // different app, which its owner could replace at any time. A card with
      // no image beats a card showing someone else's.
      { name: "twitter:card", content: "summary" },
      { property: "og:type", content: "website" },
    ],
    // The header's wallet icon; files in public/ are served from the root.
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
      { rel: "icon", type: "image/png", sizes: "32x32", href: "/favicon-32.png" },
      { rel: "apple-touch-icon", sizes: "180x180", href: "/apple-touch-icon.png" },
      { rel: "manifest", href: "/site.webmanifest" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
});
