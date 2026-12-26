import MobiusStripLogo from "@/components/MobiusStripLogo";

export const metadata = { robots: { index: false } };

export default function LogoPage() {
  return (
    <main className="fixed inset-0 grid grid-rows-2 bg-background text-foreground landscape:grid-cols-2 landscape:grid-rows-1">
      <figure className="flex min-h-0 flex-col justify-center text-center font-mono text-sm">
        <video src="/mobius-strip-logo.mp4" className="min-h-0 w-full" autoPlay loop muted playsInline />
        <figcaption>original, mp4, 225 KB</figcaption>
      </figure>
      <figure className="flex min-h-0 flex-col justify-center text-center font-mono text-sm">
        <MobiusStripLogo className="min-h-0 w-full" />
        <figcaption>new, svg, 4 KB</figcaption>
      </figure>
    </main>
  );
}
