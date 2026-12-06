/**
 * The activity log behind admin → Testers (for Google Play's closed test: who used ExiThreat,
 * on how many days, for how long, on which app version and device). Time in view comes from the
 * heartbeat (groupWeightService.addTimeToday), sign-ins from routes/auth.ts. Both are kept 60
 * days (removed by the hourly sweep) and go with the account.
 */

import { Request } from 'express';
import { prisma } from '../index';
import { indiaDay } from './groupWeight';

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long sign-ins are kept (active days follow groupWeightService's KEEP_DAYS, also 60). */
export const SIGN_IN_KEEP_DAYS = 60;

export interface ClientInfo {
  client?: string;
  appVersion?: string;
  device?: string;
}

const CLIENTS = new Set(['android', 'web', 'pwa']);

function clean(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const v = value.replace(/[^\x20-\x7E]/g, '').trim().slice(0, max);
  return v || undefined;
}

/**
 * What the request says about where it comes from: X-Client (android / web / pwa),
 * X-App-Version and X-Device. The Android app before 2.5 sends none of them; its HTTP client
 * (OkHttp) is how it is still told apart from a browser.
 */
export function clientInfo(req: Request): ClientInfo {
  const said = clean(req.get('x-client'), 10)?.toLowerCase();
  const ua = req.get('user-agent') ?? '';
  const client = said && CLIENTS.has(said) ? said : /^okhttp\//i.test(ua) ? 'android' : 'web';
  return { client, appVersion: clean(req.get('x-app-version'), 20), device: clean(req.get('x-device'), 60) };
}

/** Records a sign-in. Never throws: signing in must not fail because of the log. */
export async function recordSignIn(userId: string, method: 'password' | 'signup' | 'reset', req: Request): Promise<void> {
  try {
    const info = clientInfo(req);
    await prisma.signInEvent.create({ data: { userId, method, ...info } });
  } catch (err) {
    console.error('Could not record a sign-in:', err);
  }
}

/** Sign-ins older than SIGN_IN_KEEP_DAYS go. Never throws. */
export async function pruneSignIns(now = new Date()): Promise<void> {
  try {
    await prisma.signInEvent.deleteMany({ where: { at: { lt: new Date(now.getTime() - SIGN_IN_KEEP_DAYS * DAY_MS) } } });
  } catch (err) {
    console.error('Could not remove old sign-ins:', err);
  }
}

/** The last `count` India days, oldest first, ending today. */
export function lastDays(count: number, now = new Date()): string[] {
  const days: string[] = [];
  for (let i = count - 1; i >= 0; i--) days.push(indiaDay(new Date(now.getTime() - i * DAY_MS)));
  return days;
}

export interface TesterRow {
  id: string;
  username: string;
  pseudonym: string | null;
  isTester: boolean;
  createdAt: Date;
  /** Seconds in view per day, in the order of `days`; null on a day without any use. */
  perDay: (number | null)[];
  activeDays: number;
  totalSeconds: number;
  opens: number;
  signIns: number;
  lastSeenAt: Date | null;
  client: string | null;
  appVersion: string | null;
  device: string | null;
}

/**
 * One row per account that used ExiThreat in the last `count` days, or is marked as a tester
 * (so a tester who never opened it shows, with empty days). `testersOnly` leaves out the rest.
 */
export async function testersReport(count: number, testersOnly: boolean, now = new Date()) {
  const days = lastDays(count, now);
  const from = days[0];
  const since = new Date(now.getTime() - count * DAY_MS);
  const [active, testers, signIns] = await Promise.all([
    prisma.userActiveDay.findMany({ where: { day: { gte: from } }, orderBy: { day: 'asc' } }),
    prisma.user.findMany({ where: { isTester: true }, select: { id: true } }),
    prisma.signInEvent.groupBy({ by: ['userId'], where: { at: { gte: since } }, _count: { _all: true } }),
  ]);
  const ids = new Set<string>([...active.map((a) => a.userId), ...testers.map((t) => t.id)]);
  const users = await prisma.user.findMany({
    where: { id: { in: [...ids] }, ...(testersOnly ? { isTester: true } : {}) },
    select: { id: true, username: true, pseudonym: true, isTester: true, createdAt: true },
  });
  const signInCount = new Map(signIns.map((s) => [s.userId, s._count._all]));
  const rows: TesterRow[] = users.map((u) => {
    const mine = active.filter((a) => a.userId === u.id);
    const byDay = new Map(mine.map((a) => [a.day, a]));
    const perDay = days.map((d) => (byDay.has(d) ? byDay.get(d)!.seconds : null));
    const latest = [...mine].reverse().find((a) => a.client || a.appVersion || a.device) ?? null;
    const lastSeen = mine.reduce<Date | null>((acc, a) => {
      const t = a.lastAt ?? a.firstAt;
      return t && (!acc || t > acc) ? t : acc;
    }, null);
    return {
      ...u,
      perDay,
      activeDays: perDay.filter((s) => s !== null).length,
      totalSeconds: mine.reduce((s, a) => s + a.seconds, 0),
      opens: mine.reduce((s, a) => s + a.opens, 0),
      signIns: signInCount.get(u.id) ?? 0,
      lastSeenAt: lastSeen,
      client: latest?.client ?? null,
      appVersion: latest?.appVersion ?? null,
      device: latest?.device ?? null,
    };
  });
  // Most active first.
  rows.sort((a, b) => b.activeDays - a.activeDays || b.totalSeconds - a.totalSeconds || a.username.localeCompare(b.username));
  return { days, rows };
}

/** The report as CSV: one row per account, then minutes per day. */
export function testersCsv(report: { days: string[]; rows: TesterRow[] }): string {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['username', 'pseudonym', 'tester', 'joined', 'active_days', 'total_minutes', 'visits', 'sign_ins', 'last_seen', 'client', 'app_version', 'device', ...report.days.map((d) => `min_${d}`)];
  const lines = report.rows.map((r) => [
    r.username, r.pseudonym, r.isTester ? 'yes' : 'no', r.createdAt, r.activeDays, Math.round(r.totalSeconds / 60), r.opens, r.signIns,
    r.lastSeenAt, r.client, r.appVersion, r.device, ...r.perDay.map((s) => (s === null ? '' : Math.round(s / 60))),
  ].map(esc).join(','));
  return [head.join(','), ...lines].join('\n') + '\n';
}
