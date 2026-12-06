'use client';

/**
 * Admin → Testers: who used ExiThreat in the last days, for Google Play's closed test (12
 * testers for 14 days). Minutes in view per day, active days, visits, sign-ins, last seen, and
 * the client, version and device last used. Mark the test's testers to filter on them.
 * Kept 60 days (backend services/activityLog.ts).
 */

import { Fragment, useState } from 'react';
import { admin, type SignInRow, type TesterRow } from '@/lib/adminApi';
import { Badge, Button, Card, ErrorLine, Loading, Stat, Tabs, useLoad, when } from './ui';

const TARGET_TESTERS = 12;
const TARGET_DAYS = 14;

function minutes(seconds: number): string {
  if (seconds <= 0) return '0';
  const m = Math.round(seconds / 60);
  return m === 0 ? '<1' : String(m);
}

function dayLabel(day: string): string {
  const [, month, date] = day.split('-');
  return `${Number(date)}/${Number(month)}`;
}

const METHODS: Record<string, string> = { password: 'Signed in', signup: 'Signed up', reset: 'Password reset' };

function SignIns({ userId }: { userId: string }) {
  const { data, error } = useLoad(() => admin.signIns(userId), [userId]);
  if (error) return <ErrorLine error={error} />;
  if (!data) return <div className="text-xs font-mono text-gray-500">Loading sign-ins…</div>;
  if (data.signIns.length === 0) return <div className="text-xs font-mono text-gray-500">No sign-ins in the last 60 days.</div>;
  return (
    <ul className="flex flex-col gap-1">
      {data.signIns.map((s: SignInRow, i) => (
        <li key={i} className="text-xs font-mono text-gray-300 break-words">
          {when(s.at)} · {METHODS[s.method] ?? s.method} · {s.client ?? '—'}
          {s.appVersion ? ` ${s.appVersion}` : ''}{s.device ? ` · ${s.device}` : ''}
        </li>
      ))}
    </ul>
  );
}

export default function Testers() {
  const [only, setOnly] = useState<'all' | 'testers'>('all');
  const [days, setDays] = useState(TARGET_DAYS);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { data, error, reload } = useLoad(() => admin.testers(days, only === 'testers'), [days, only]);

  const toggleTester = async (row: TesterRow) => {
    setBusy(true);
    try {
      await admin.setTester(row.id, !row.isTester);
      reload();
    } catch (err) {
      window.alert((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    try {
      await admin.testersCsv(days, only === 'testers');
    } catch (err) {
      window.alert((err as Error).message);
    }
  };

  if (error) return <ErrorLine error={error} />;
  if (!data) return <Loading />;

  const rows = data.rows;
  const testers = rows.filter((r) => r.isTester);
  const steady = testers.filter((r) => r.activeDays >= Math.min(days, 10)).length;
  const today = data.days[data.days.length - 1];
  const activeToday = rows.filter((r) => r.perDay[r.perDay.length - 1] !== null).length;

  return (
    <div className="flex flex-col gap-4">
      <Card
        title="Testers (Google Play closed test)"
        actions={(
          <>
            <Tabs value={only} options={[['all', 'Everyone'], ['testers', 'Testers only']]} onChange={setOnly} />
            <Tabs value={String(days)} options={[['14', '14 days'], ['30', '30 days']]} onChange={(v) => setDays(Number(v))} />
            <Button onClick={download}>Download CSV</Button>
          </>
        )}
      >
        <p className="text-xs font-mono text-gray-400 mb-3">
          Google Play needs at least {TARGET_TESTERS} testers opted in for {TARGET_DAYS} days in a row. Opting in is shown in Play
          Console; this shows how they used ExiThreat (time with it open and in view, by India day). Tick &ldquo;Tester&rdquo; for
          the accounts that belong to the test. Kept 60 days.
        </p>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <Stat label="Accounts listed" value={rows.length} />
          <Stat label="Marked as testers" value={testers.length} note={`target ${TARGET_TESTERS}`} />
          <Stat label={`Testers active ≥ ${Math.min(days, 10)} days`} value={steady} />
          <Stat label={`Used it today (${dayLabel(today)})`} value={activeToday} />
        </div>
      </Card>

      <Card title={`Per account · minutes per day, ${dayLabel(data.days[0])} – ${dayLabel(today)}`}>
        {rows.length === 0 && <p className="text-xs font-mono text-gray-500">Nobody yet.</p>}
        {rows.length > 0 && (
          <div className="overflow-x-auto -mx-1">
            <table className="text-xs font-mono border-separate border-spacing-x-1 border-spacing-y-0.5">
              <thead>
                <tr className="text-gray-500 text-left">
                  <th className="pr-2">Account</th>
                  <th>Tester</th>
                  <th title="Days with any use">Days</th>
                  <th title="Minutes in view">Min</th>
                  <th title="Visits (a new one after 10 minutes away)">Visits</th>
                  <th>Sign-ins</th>
                  <th className="pr-2">Last seen</th>
                  <th className="pr-2">Client</th>
                  {data.days.map((d) => (
                    <th key={d} className="text-center text-gray-600 whitespace-nowrap">{dayLabel(d)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <Fragment key={r.id}>
                    <tr className="text-gray-300 align-top">
                      <td className="pr-2 whitespace-nowrap">
                        <button className="text-accent-teal hover:underline" onClick={() => setOpen(open === r.id ? null : r.id)}>
                          {r.username}
                        </button>
                      </td>
                      <td className="text-center">
                        <input
                          type="checkbox"
                          aria-label={`${r.username} is a tester`}
                          checked={r.isTester}
                          disabled={busy}
                          onChange={() => void toggleTester(r)}
                        />
                      </td>
                      <td className="text-center">{r.activeDays}/{data.days.length}</td>
                      <td className="text-right">{minutes(r.totalSeconds)}</td>
                      <td className="text-right">{r.opens}</td>
                      <td className="text-right">{r.signIns}</td>
                      <td className="pr-2 whitespace-nowrap text-gray-400">{when(r.lastSeenAt)}</td>
                      <td className="pr-2 whitespace-nowrap">
                        {r.client ? <Badge tone={r.client === 'android' ? 'teal' : 'plain'}>{r.client}{r.appVersion ? ` ${r.appVersion}` : ''}</Badge> : '—'}
                      </td>
                      {r.perDay.map((s, i) => (
                        <td
                          key={i}
                          className={`text-center rounded px-1 ${s === null ? 'text-gray-700' : s >= 600 ? 'bg-accent-teal/30 text-gray-100' : 'bg-accent-teal/10 text-gray-300'}`}
                        >
                          {s === null ? '·' : minutes(s)}
                        </td>
                      ))}
                    </tr>
                    {open === r.id && (
                      <tr>
                        <td colSpan={8 + data.days.length} className="py-2">
                          <div className="p-3 bg-navy-900 rounded-lg border border-gray-800 flex flex-col gap-2">
                            <div className="text-xs font-mono text-gray-400">
                              {r.pseudonym ? `${r.pseudonym} · ` : ''}joined {when(r.createdAt)}
                              {r.device ? ` · last device ${r.device}` : ''}
                            </div>
                            <SignIns userId={r.id} />
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
