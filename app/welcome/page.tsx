"use client";

import { useEffect } from "react";

export default function Welcome() {
  useEffect(() => {
    const w = window.open("/welcome/Yoonseo.vcf", "_blank");
    if (!w) {
      window.location.href = "/welcome/Yoonseo.vcf";
    }
  }, []);

  return null;
}
