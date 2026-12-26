import Script from "next/script";

const UMAMI_WEBSITE_ID = "b46e0b8c-6fd1-4afb-bb15-6fabee317673";

/** Analytics for the whole site, but not the Studio. /x is proxied to our own Umami (next.config.ts). */
export default function FrontendLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      {children}
      <Script
        src="/x/s.js"
        strategy="afterInteractive"
        data-host-url="/x"
        data-domains="feed.markusevanger.no"
        data-website-id={UMAMI_WEBSITE_ID}
      />
    </>
  );
}
