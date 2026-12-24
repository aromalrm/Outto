import { Logo } from "@/components/ui/logo";
import { currentBrand } from "@/lib/brand/brand";
import { inkOn } from "@/lib/brand/host";

/** The organization's colour, when it set one. Render inside Suspense. */
export async function BrandStyle() {
  const b = await currentBrand();
  if (!b.accent) return null;
  return <style>{`:root{--accent:${b.accent};--on-accent:${inkOn(b.accent)}}`}</style>;
}

/** The organization's logo or name, else Outto's wordmark. Render inside Suspense. */
export async function BrandLogo({ size = 20 }: { size?: number }) {
  const b = await currentBrand();
  if (b.logo) {
    // eslint-disable-next-line @next/next/no-img-element -- any host's logo, sized by height
    return <img src={b.logo} alt={b.name} style={{ height: size * 1.3, width: "auto", maxWidth: 180 }} className="object-contain" />;
  }
  if (b.custom) {
    return (
      <span className="font-bold leading-none" style={{ fontFamily: "var(--font-display)", fontSize: size * 1.05 }}>
        {b.name}
      </span>
    );
  }
  return <Logo size={size} />;
}

export async function BrandName() {
  return (await currentBrand()).name;
}
