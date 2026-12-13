/** Profile form pieces shared by onboarding (ProfilePage) and Settings (US-20). */

export type Goal = 'bulk' | 'cut' | 'maintain';

/** The profile as GET/PUT /api/profile return it. */
export interface Profile {
  gender: string; birthDate: string; heightCm: number; currentWeightKg: number; activityLevel: string;
  goal: string; targetWeightKg: number; timeframeWeeks: number; timezone: string;
  weeklyRateKg?: number; tdee?: number; dailyAdjustmentKcal?: number; targetCalories?: number;
}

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
  if (!birthDate || Number.isNaN(birth.getTime())) return NaN;
  let age = today.getFullYear() - birth.getFullYear();
  if (today.getMonth() < birth.getMonth() || (today.getMonth() === birth.getMonth() && today.getDate() < birth.getDate())) age--;
  return age;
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
export function timeframeError(raw: string) {
  const weeks = Number(raw);
  return !raw || !Number.isInteger(weeks) || weeks < 1 || weeks > 104 ? 'Enter a whole number of weeks between 1 and 104.' : '';
}

export const browserTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
