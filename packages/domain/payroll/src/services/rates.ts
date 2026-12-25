/**
 * The rates board on the payroll screen: every active instructor with the general rate in force (per hour or per
 * lesson) and what the month comes to so far, from the lessons held and the rates as they stand. Nothing is stored;
 * the monthly run stays the record.
 */
import { BillingPeriod } from '@rswim/contracts';
import type { Tx } from '@rswim/db';
import { lessonsTaught } from '@rswim/domain-scheduling';
import { listStaff, payRulesOf } from '@rswim/domain-staff';
import { computeStaffPay, periodBounds, type PayRuleRow } from '../policies';
import { toRuleRow, toWorkItem } from './runs';

export interface RateRow {
  staffId: string;
  name: string;
  employmentType: string;
  /** The general rate (any program, any place) in force on `asOf`, or null. */
  rate: PayRuleRow | null;
  /** Rates for a program or a place, shown only as a count. */
  specialRates: number;
  lessons: number;
  minutes: number;
  /** Work and travel the month's lessons pay so far, before adjustments. */
  grossAgorot: number;
  unpriced: number;
  /** Whether the instructor ever had any rate. */
  hasAnyRate: boolean;
}

const inForce = (r: PayRuleRow, date: string) =>
  r.effectiveFrom <= date && (r.effectiveTo === null || date < r.effectiveTo);

export async function rateBoard(tx: Tx, period: string, today: string): Promise<RateRow[]> {
  const { from, to } = periodBounds(BillingPeriod.parse(period));
  const asOf = today < to ? (today < from ? from : today) : to;
  const staff = (await listStaff(tx)).filter((s) => s.status === 'active');
  const ids = staff.map((s) => s.id);
  if (ids.length === 0) return [];
  const [rules, lessons] = await Promise.all([
    payRulesOf(tx, ids),
    lessonsTaught(tx, { from, to }),
  ]);
  return staff.map((s) => {
    const own = rules.filter((r) => r.staffMemberId === s.id).map(toRuleRow);
    const general = own
      .filter((r) => r.programId === null && r.venueId === null && inForce(r, asOf))
      .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1));
    const mine = lessons.filter((l) => l.staffId === s.id);
    const pay = computeStaffPay(mine.map(toWorkItem), own);
    return {
      staffId: s.id,
      name: `${s.firstName} ${s.lastName}`,
      employmentType: s.employmentType,
      rate: general[0] ?? null,
      specialRates: own.filter((r) => (r.programId || r.venueId) && inForce(r, asOf)).length,
      lessons: mine.length,
      minutes: mine.reduce((n, l) => n + l.minutes, 0),
      grossAgorot: pay.payslip + pay.transfer,
      unpriced: pay.unpriced.length,
      hasAnyRate: own.length > 0,
    };
  });
}
