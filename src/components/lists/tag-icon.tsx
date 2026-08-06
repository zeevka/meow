"use client";

import {
  Apple,
  Baby,
  Beef,
  CircleDollarSign,
  Clock,
  Cookie,
  Dog,
  Egg,
  Fish,
  Flame,
  Gift,
  Heart,
  House,
  Leaf,
  Milk,
  PartyPopper,
  Pill,
  Shield,
  Snowflake,
  Sprout,
  Star,
  TriangleAlert,
  Wheat,
  Zap,
  type LucideIcon,
} from "lucide-react";

import { normalizeTagIcon, type TagIconKey } from "@/lib/tag-icons";

const ICONS: Record<TagIconKey, LucideIcon> = {
  zap: Zap,
  alert: TriangleAlert,
  clock: Clock,
  star: Star,
  heart: Heart,
  flame: Flame,
  snowflake: Snowflake,
  leaf: Leaf,
  sprout: Sprout,
  wheat: Wheat,
  milk: Milk,
  beef: Beef,
  fish: Fish,
  egg: Egg,
  apple: Apple,
  cookie: Cookie,
  baby: Baby,
  dog: Dog,
  house: House,
  pill: Pill,
  gift: Gift,
  party: PartyPopper,
  shield: Shield,
  dollar: CircleDollarSign,
};

type TagIconProps = {
  icon: string | null | undefined;
  className?: string;
};

export function TagIcon({ icon, className }: TagIconProps) {
  const Icon = ICONS[normalizeTagIcon(icon)];
  return <Icon className={className} />;
}
