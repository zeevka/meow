import type { Metadata, Viewport } from "next";

import { Providers } from "@/components/providers";
import { ServiceWorkerRegistration } from "@/components/service-worker-registration";
import { frankRuhlLibre, rubik } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: "MEOW",
  description: "A warm, shared grocery list PWA for phones and desktops.",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "MEOW",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#526244",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`h-full antialiased ${rubik.variable} ${frankRuhlLibre.variable}`}
    >
      <body className="min-h-full">
        <Providers>{children}</Providers>
        <ServiceWorkerRegistration />
      </body>
    </html>
  );
}
