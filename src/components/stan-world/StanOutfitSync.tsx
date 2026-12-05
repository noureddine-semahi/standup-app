"use client";

import { useEffect } from "react";
import { startOutfitSync } from "@/lib/stanOutfitAccount";

/** Mounted once in the root layout, so every Stan in the app wears the signed-in account's choice. */
export default function StanOutfitSync() {
  useEffect(() => startOutfitSync(), []);
  return null;
}
