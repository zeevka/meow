"use client";

import { ShoppingBasket } from "lucide-react";
import { useState } from "react";

import { copy, getDirection, type AppLocale } from "@/lib/i18n";

type GoogleSignInProps = {
  locale: AppLocale;
  nextPath?: string;
  initialMessage?: string | null;
};

export function GoogleSignIn({
  locale,
  nextPath = "/",
  initialMessage = null,
}: GoogleSignInProps) {
  const [activeLocale, setActiveLocale] = useState<AppLocale>(locale);
  const t = copy[activeLocale];
  const [message, setMessage] = useState<string | null>(initialMessage);
  const [pending, setPending] = useState(false);

  async function handleGoogleSignIn() {
    try {
      setPending(true);
      setMessage(null);

      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextPath)}&locale=${activeLocale}`,
        },
      });

      if (error) {
        throw error;
      }
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Unable to sign in",
      );
      setPending(false);
    }
  }

  return (
    <section
      dir={getDirection(activeLocale)}
      className="paper-panel relative w-full overflow-hidden p-8 sm:p-10"
    >
      <div className="absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-tomato/45 to-transparent" />
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-3 text-olive">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-olive/12">
            <ShoppingBasket className="h-5 w-5" />
          </div>
          <div>
            <p className="eyebrow">{t.appName}</p>
            <p className="text-sm text-ink/60">{t.tagline}</p>
          </div>
        </div>

        <button
          type="button"
          className="btn-ghost min-w-[5.5rem] justify-center"
          onClick={() =>
            setActiveLocale((current) => (current === "he" ? "en" : "he"))
          }
        >
          {activeLocale === "he" ? "EN" : "עב"}
        </button>
      </div>

      <div className="mt-8 space-y-4">
        <h1 className="display-title text-4xl sm:text-5xl">{t.signInTitle}</h1>
        <p className="max-w-xl text-base leading-8 text-ink/72">{t.signInBody}</p>
      </div>

      <div className="mt-8 space-y-4">
        <button
          type="button"
          disabled={pending}
          onClick={handleGoogleSignIn}
          className="btn-primary w-full justify-center gap-3"
        >
          <GoogleIcon className="h-4 w-4" />
          {t.continueWithGoogle}
        </button>

        {message ? (
          <p className="rounded-[20px] border border-olive/12 bg-olive/8 px-4 py-3 text-sm text-olive">
            {message}
          </p>
        ) : null}
      </div>
    </section>
  );
}

function GoogleIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v2.98h3.89c2.28-2.1 3.53-5.2 3.53-8.8z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.89-2.98c-1.08.72-2.46 1.16-4.04 1.16-3.11 0-5.74-2.1-6.68-4.92H1.3v3.07A11.99 11.99 0 0 0 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.32 14.35a7.2 7.2 0 0 1 0-4.7V6.58H1.3a12 12 0 0 0 0 10.84l4.02-3.07z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.76 0 3.34.6 4.58 1.79l3.44-3.44C17.94 1.18 15.24 0 12 0 7.31 0 3.26 2.69 1.3 6.58l4.02 3.07C6.26 6.85 8.89 4.75 12 4.75z"
      />
    </svg>
  );
}
