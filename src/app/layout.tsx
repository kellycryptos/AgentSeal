import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AgentSeal",
  description: "Verifiable AI execution on Walrus and Arc",
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "32x32" },
    ],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#0a0a0f] text-[#f4f4f6] antialiased selection:bg-blue-500/25">
        {children}
      </body>
    </html>
  );
}
