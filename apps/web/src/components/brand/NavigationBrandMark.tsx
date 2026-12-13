import { useLayoutEffect, useRef } from "react";
import { useRouter } from "@tanstack/react-router";
import { mountBrandMotion, sameBrandPage } from "@openrum/design-tokens/brand-motion";
import "@openrum/design-tokens/brand-motion.css";
import { BrandMark } from "./BrandMark";

export function NavigationBrandMark() {
  const ref = useRef<SVGSVGElement>(null);
  const router = useRouter();
  useLayoutEffect(() => {
    if (!ref.current) return;
    const motion = mountBrandMotion(ref.current);
    // Project selection and ordinary navigation share the resolved route event.
    const unsubscribe = router.subscribe("onRendered", ({ fromLocation, toLocation }) => {
      if (
        fromLocation &&
        !sameBrandPage(fromLocation.pathname, "/") &&
        !sameBrandPage(fromLocation.pathname, toLocation.pathname)
      ) {
        motion.navigate();
      }
    });
    return () => {
      unsubscribe();
      motion.dispose();
    };
  }, [router]);

  return <BrandMark size="lockup" className="[&_svg]:size-[30px]" navigation ref={ref} />;
}
