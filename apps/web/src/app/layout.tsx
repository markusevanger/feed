



import localFont from 'next/font/local'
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
    // data-layout is set by the inline script before hydration
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        {/* Feed layout variant (Header toggle), applied before paint so there's no flash and #anchors land right */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var l=localStorage.getItem("layout");if(l==="float"||l==="organic")document.documentElement.dataset.layout=l}catch(e){}`,
          }}
        />
      </head>
      <body className={`${arrayFont.variable} antialiased`}>
        {children}
        <BreakpointIndicator />
        <DevPerformanceMonitor />
      </body>
    </html>
  );
}
