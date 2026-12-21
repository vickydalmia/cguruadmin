import type { Problem } from '../../../utils/write-validation/problems';
import { toValidationError } from '../../../utils/write-validation/problems';

const RANGES = [
  ['featured', 'offersPerTab', 2, 24],
  ['productSection', 'dealLimit', 4, 24],
  ['exploreCategories', 'offersPerLoad', 4, 24],
] as const;

export function christmasPageProblems(data: any): Problem[] {
  if (!data || typeof data !== 'object') return [];
  const problems: Problem[] = [];
  for (const [section, field, min, max] of RANGES) {
    const value = data[section]?.[field];
    if (value == null) continue;
    if (!Number.isInteger(value) || value < min || value > max) problems.push({ path: [section, field], message: `Enter a whole number from ${min} to ${max}.` });
  }
  return problems;
}

export function validateChristmasPage(data: any): void {
  const problems = christmasPageProblems(data);
  if (problems.length) throw toValidationError(problems);
}
