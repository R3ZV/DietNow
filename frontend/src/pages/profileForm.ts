/** Profile form pieces shared by onboarding and Settings (US-20). */

export type Goal = 'bulk' | 'cut' | 'maintain';

/** The profile as GET/PUT /api/profile return it. */
export interface Profile {
  gender: string; birthDate: string; heightCm: number; currentWeightKg: number; activityLevel: string;
  goal: Goal; targetWeightKg: number; timeframeWeeks: number; timezone: string;
  dietPreference?: string;
  weeklyRateKg: number; tdee?: number; dailyAdjustmentKcal?: number; targetCalories?: number;
}

export const dietPresets = [
  ['high-protein', 'High-protein', '35% protein · 40% carbs · 25% fat'],
  ['balanced', 'Balanced', '25% protein · 45% carbs · 30% fat'],
  ['vegetarian', 'Vegetarian', 'Protein from dairy, eggs, legumes'],
  ['low-carb', 'Low-carb', '30% protein · 20% carbs · 50% fat'],
];

export const activities = [['sedentary', 'Sedentary'], ['light', 'Lightly active'], ['moderate', 'Moderately active'], ['very', 'Very active'], ['extra', 'Extra active']];
export const goalLabels: Record<Goal, string> = { bulk: 'Bulk', cut: 'Cut', maintain: 'Maintain' };

/** Same rule as the backend's nutrition.DeduceGoal: weights within 0.05 kg count as reached. */
export const GOAL_TOLERANCE_KG = 0.05;
export function deduceGoal(currentKg: number, targetKg: number): Goal {
  const diff = targetKg - currentKg;
  return diff > GOAL_TOLERANCE_KG ? 'bulk' : diff < -GOAL_TOLERANCE_KG ? 'cut' : 'maintain';
}

/** Age in whole years on `today`, or NaN for an unparseable date. */
function ageOn(birthDate: string, today = new Date()) {
  const birth = new Date(`${birthDate}T00:00:00`);
  if (Number.isNaN(birth.getTime())) return NaN;
  let age = today.getFullYear() - birth.getFullYear();
  if (today.getMonth() < birth.getMonth() || (today.getMonth() === birth.getMonth() && today.getDate() < birth.getDate())) age--;
  return age;
}

/** Parse the onboarding birthday format without allowing Date to normalize invalid days. */
export function parseBirthday(value: string) {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (!match) return null;
  const [, dayText, monthText, yearText] = match;
  const day = Number(dayText), month = Number(monthText), year = Number(yearText);
  const date = new Date(year, month - 1, day);
  return year >= 1000 && date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
}

const outside = (raw: string, min: number, max: number) => !raw || !(Number(raw) >= min && Number(raw) <= max);

/** Client-side copy of the backend's biometric bounds (US-01); errors are keyed by field name. */
export function validateBiometrics(f: { gender: string; birthDate: string; heightCm: string; currentWeightKg: string; activityLevel: string }) {
  const errors: Record<string, string> = {};
  if (!['male', 'female'].includes(f.gender)) errors.gender = 'Select a gender.';
  const age = ageOn(f.birthDate);
  if (Number.isNaN(age) || age < 13 || age > 100) errors.birthDate = 'Enter a birth date for an age between 13 and 100.';
  if (outside(f.heightCm, 100, 250)) errors.heightCm = 'Enter a height between 100 and 250 cm.';
  if (outside(f.currentWeightKg, 30, 300)) errors.currentWeightKg = 'Enter a weight between 30 and 300 kg.';
  if (!activities.some(([value]) => value === f.activityLevel)) errors.activityLevel = 'Select an activity level.';
  return errors;
}

export const targetWeightError = (raw: string) => outside(raw, 30, 300) ? 'Enter a target weight between 30 and 300 kg.' : '';

// US-03: the weekly rate is fixed per direction (mirrors the API's nutrition.WeeklyRate),
// so there is no timeframe input and no pace to get wrong.
export const WEEKLY_RATE_KG: Record<string, number> = { bulk: 0.25, cut: -0.5, maintain: 0 };

/** Whole weeks to reach the target at the goal's fixed rate, e.g. +2.5 kg at 0.25 kg/week = 10. */
export function weeksToTarget(goal: string, current: number, target: number) {
  const rate = WEEKLY_RATE_KG[goal];
  if (!rate) return 0;
  return Math.max(1, Math.ceil(Number((Math.abs(target - current) / Math.abs(rate)).toFixed(6))));
}

/** Weekly rate, e.g. "+0.25 kg/week" or "-0.5 kg/week". */
export function formatRate(rate: number) {
  return `${rate > 0 ? '+' : ''}${rate} kg/week`;
}

export const browserTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
