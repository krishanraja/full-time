import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** A match or club name as set type: a real apostrophe in Nott’m Forest.
 *  For display only; stored names and lookups keep the plain one. */
export function curly(name: string) {
  return name.replace(/'/g, "’");
}
