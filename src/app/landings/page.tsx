import type { Metadata } from "next";
import { LandingsApp } from "@/components/LandingsApp";

export const metadata: Metadata = { title: "Landings · OFP Planner" };

export default function Landings() {
  return <LandingsApp />;
}
