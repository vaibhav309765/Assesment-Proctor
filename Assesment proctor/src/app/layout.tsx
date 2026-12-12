import type { Metadata } from "next";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";
import "./globals.css";

export const metadata: Metadata = {
  title: "Proctor | Minimalist Technical Assessment",
  description:
    "Streamlined proctored technical assessment platform with integrity telemetry and reviewer audit dashboard.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <header className="site-header">
          <Link href="/" className="site-brand">
            <ShieldCheck size={18} strokeWidth={1.75} aria-hidden="true" />
            <span>Proctor</span>
          </Link>
          <nav className="site-nav" aria-label="Primary navigation">
            <Link href="/">Candidate</Link>
            <Link href="/questions">Questions</Link>
            <Link href="/reviewer">Reviewer Dashboard</Link>
            <ThemeToggle />
          </nav>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
