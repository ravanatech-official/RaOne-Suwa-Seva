import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import { FirebaseProvider } from "@/components/firebase-provider";
import { AppErrorBoundary } from "@/components/error-boundary";
import { PwaBootstrap } from "@/components/pwa-controls";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({
  variable: "--font-jakarta",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-mono-jet",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: "RaOne Suwa Seva — Pharmacy Management System | Ravana Tech",
  description:
    "Enterprise Pharmacy Point-of-Sale, FEFO Batch Control & Inventory Platform by Ravana Tech.",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Suwa Seva",
  },
  icons: {
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    title: "RaOne Suwa Seva — Ravana Tech",
    description:
      "Enterprise Pharmacy Point-of-Sale, FEFO Batch Control & Inventory Platform by Ravana Tech.",
  },
};

export const viewport: Viewport = {
  themeColor: "#031024",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${jakarta.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <body className="min-h-full">
        <PwaBootstrap />
        <AppErrorBoundary>
          <FirebaseProvider>{children}</FirebaseProvider>
        </AppErrorBoundary>
      </body>
    </html>
  );
}
