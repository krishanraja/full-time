export function planBrief(input: {
  issues: Array<{
    number: number;
    title: string;
    state: string;
    body?: string | null;
    pull_request?: unknown;
  }>;
  title: string;
  question: string | null;
}): { done: boolean; since: string; keep: number | null; close: number[] };
