import type { Metadata, Viewport } from "next";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Spoolroom", template: "%s · Spoolroom" },
  description: "A shared 3D printing workspace: filament quotas, print queue and G-code analysis for households.",
  applicationName: "Spoolroom",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f3f2ee" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0b0a" },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

// Applies the stored theme before first paint to avoid a flash. Without a stored choice, the
// public tools (/, /analyze, /slice) use the dark workspace; other pages follow the system.
const themeScript = `(function(){try{var t=localStorage.getItem('sr-theme');if(t!=='light'&&t!=='dark'){t=/^\\/(analyze|slice)?$/.test(location.pathname)||matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}document.documentElement.dataset.theme=t}catch(e){document.documentElement.dataset.theme='light'}})()`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
