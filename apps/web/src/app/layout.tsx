



import localFont from 'next/font/local'
import Script from 'next/script'
import { BreakpointIndicator } from "@/components/BreakpointIndicator";
import { DevPerformanceMonitor } from "@/components/DevPerformanceMonitor";
import "./globals.css";



const arrayFont = localFont({
  src: [
    {
      path: './fonts/Array-Regular.woff2',
      style: 'normal',
      weight: '400',
    },
    {
      path: './fonts/Array-Bold.woff2',
      style: 'bold',
      weight: '700',
    }
  ],
  display: 'swap',
  variable: '--font-array',
})


export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {



  return (
    <html lang="en" className="dark">
      <body className={`${arrayFont.variable} antialiased`}>
        {children}
        <BreakpointIndicator />
        <DevPerformanceMonitor />
        {/* Spin the favicon globe on the site (not the Studio). Browsers that ignore favicon changes
            (Safari) keep the static icon.png / favicon.ico. Updates every icon link each tick, so it
            survives Next re-rendering the metadata links. */}
        <Script id="favicon-spin" strategy="afterInteractive">{`
          if (!location.pathname.startsWith('/studio') && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
            const frames = ['🌍', '🌎', '🌏'].map((e) => 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y=".9em" font-size="90">' + e + '</text></svg>'));
            let i = 0;
            setInterval(() => {
              i = (i + 1) % frames.length;
              document.querySelectorAll('link[rel="icon"]').forEach((l) => { l.type = 'image/svg+xml'; l.href = frames[i]; });
            }, 700);
          }
        `}</Script>
      </body>
    </html>
  );
}
