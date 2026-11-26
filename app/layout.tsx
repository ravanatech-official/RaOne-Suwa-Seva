import type { Metadata } from "next";
import { JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import { FirebaseProvider } from "@/components/firebase-provider";
import { AppErrorBoundary } from "@/components/error-boundary";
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
  openGraph: {
    title: "RaOne Suwa Seva — Ravana Tech",
    description:
      "Enterprise Pharmacy Point-of-Sale, FEFO Batch Control & Inventory Platform by Ravana Tech.",
  },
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
        <AppErrorBoundary>
          <FirebaseProvider>{children}</FirebaseProvider>
        </AppErrorBoundary>
      </body>
    </html>
  );
}
