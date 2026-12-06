/**
 * API test: starts the real server against an empty, throwaway PostgreSQL schema and walks
 * through the rules that matter: who can read what, the first look, voting and moving, the
 * accounts: one per email address and mobile number, sign-in and password reset, and the admin
 * page's controls. Run with `npm run test:api`.
 *
 * Needs DATABASE_URL to point at a PostgreSQL server it may create a schema on (the local
 * development database is fine: it works in a schema of its own and removes it afterwards).
 * The schema is built with `prisma migrate deploy`, so this also proves the migrations.
 */

import { generateKeyPairSync, sign } from 'crypto';
import { spawn, spawnSync } from 'child_process';
import path from 'path';
import http from 'http';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';
import { openContact } from '../services/contactSeal';
import { indiaDay } from '../services/groupWeight';

const ROOT = path.join(__dirname, '..', '..');

const PASS_KEYS = generateKeyPairSync('ed25519');
function adminPassFor(opts: { aud?: string; expiresIn?: number; key?: 'test' | 'other' } = {}): string {
  const iat = Math.floor(Date.now() / 1000);
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const input = `${b64({ alg: 'EdDSA', typ: 'JWT', kid: '1' })}.${b64({ iss: 'https://iyugam.com/admin', aud: opts.aud ?? 'exithreat', sub: 'alice@example.com', iat, exp: iat + (opts.expiresIn ?? 3600) })}`;
  const key = opts.key === 'other' ? generateKeyPairSync('ed25519').privateKey : PASS_KEYS.privateKey;
  return `${input}.${sign(null, Buffer.from(input), key).toString('base64url')}`;
}
// Not 4190: fetch refuses a list of ports reserved for other protocols, and that is one.
const PORT = 4180;
const API = `http://localhost:${PORT}/api`;
const PASSWORD = 'test-password-1';

const baseUrl = process.env.DATABASE_URL;
if (!baseUrl) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}
const schema = `apitest_${Date.now().toString(36)}`;
const testUrl = `${baseUrl.split('?')[0]}?schema=${schema}`;
const env = {
  ...process.env,
  DATABASE_URL: testUrl,
  PORT: String(PORT),
  JWT_SECRET: 'api-test-secret-0123456789-0123456789',
  GROUP_MIN_MEMBERS: '2',
  // With full groups, a new account can only go where the test has made room.
  GROUP_MAX_MEMBERS: '2',
  REGISTER_LIMIT_PER_DAY: '1000',
  LOGIN_ATTEMPTS: '3',
  CODE_SENDS_PER_HOUR: '1000',
  CODE_RESEND_SECONDS: '2',
  // The test sets group weights itself; the start-up recalculation must not undo them.
  SWEEP_START_DELAY_SECONDS: '3600',
  // No Gmail account: the server prints each email code, and the test reads it there.
  GMAIL_USER: '',
  GMAIL_APP_PASSWORD: '',
  // Mobile numbers are confirmed with "test-phone:<number>" instead of a Firebase token.
  PHONE_TOKEN_TEST: '1',
  // Officers are "test-officer:<id>" instead of a ProMic session.
  LE_OFFICER_TEST: '1',
  // Admins are "test-admin:<name>" instead of a ProMic Firebase sign-in.
  ADMIN_TEST: '1',
  // iYugam Admin passes are signed with a test key (adminPassFor below).
  ADMIN_PASS_PUBLIC_KEY: PASS_KEYS.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  // A stand-in for the AI redactor (fakeRedactor below).
  REDACTOR_URL: `http://localhost:${PORT + 1}`,
  REDACTOR_TIMEOUT_MS: '3000',
  NODE_ENV: 'test',
};

/**
 * Stands in for the AI redactor: finds "ravi" in lower case as a person (which the patterns
 * cannot), and fails for any text containing "redactor-down".
 */
function fakeRedactor(): http.Server {
  return http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      if (req.url === '/health') {
        res.end('{"ok":true}');
        return;
      }
      const { text = '' } = JSON.parse(body || '{}') as { text?: string };
      if (text.includes('redactor-down')) {
        res.statusCode = 500;
        res.end('{}');
        return;
      }
      const entities = [...text.matchAll(/\bravi\b/g)].map((m) => ({ start: m.index, end: m.index! + 4, label: 'person', score: 0.9 }));
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ entities }));
    });
  }).listen(PORT + 1);
}
const prisma = new PrismaClient({ datasources: { db: { url: testUrl } } });

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    passed++;
    console.log(`  ok    ${name}`);
  } else {
    failed++;
    console.log(`  FAIL  ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The groups a post is in now. */
async function groupsHolding(postId: string): Promise<string[]> {
  return (await prisma.postPlacement.findMany({ where: { postId }, select: { groupId: true } })).map((p) => p.groupId);
}

interface Reply {
  status: number;
  json: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any;
}

// An admin's requests carry an iYugam Admin pass, as from a tab opened in iYugam Admin;
// callWithPass sends a chosen one (or none) instead.
async function call(method: string, route: string, token?: string, body?: unknown): Promise<Reply> {
  return callWithPass(method, route, token, body, token?.startsWith('test-admin:') ? adminPassFor() : null);
}

async function callWithPass(method: string, route: string, token: string | undefined, body: unknown, pass: string | null): Promise<Reply> {
  const res = await fetch(API + route, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(pass ? { 'x-iyugam-admin-pass': pass } : {}),
      'Content-Type': 'application/json',
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const type = res.headers.get('content-type') ?? '';
  if (type.includes('json')) return { status: res.status, json: true, data: await res.json() };
  return { status: res.status, json: false, data: Buffer.from(await res.arrayBuffer()) };
}

interface TestUser {
  token: string;
  userId: string;
  username: string;
}

// Codes the server printed, by verification id.
const codes = new Map<string, string>();

async function codeFor(verificationId: string): Promise<string> {
  for (let i = 0; i < 50 && !codes.has(verificationId); i++) await sleep(50);
  const code = codes.get(verificationId);
  if (!code) throw new Error(`No code was printed for ${verificationId}`);
  return code;
}

/** Confirms an email (code) or mobile number (test token); returns the verification id. */
async function confirm(channel: 'email' | 'phone', value: string): Promise<string> {
  if (channel === 'phone') {
    const r = await call('POST', '/auth/verify/phone', undefined, { idToken: `test-phone:${value}` });
    if (r.status !== 200) throw new Error(`verify/phone ${value}: ${JSON.stringify(r.data)}`);
    return r.data.verificationId;
  }
  const started = await call('POST', '/auth/verify/start', undefined, { channel, value });
  if (started.status !== 200) throw new Error(`verify/start ${value}: ${JSON.stringify(started.data)}`);
  const { verificationId } = started.data;
  await call('POST', '/auth/verify/check', undefined, { verificationId, code: await codeFor(verificationId) });
  return verificationId;
}

let nextContact = 0;
/** A fresh email address and mobile number for each test account. */
function newContact(): { email: string; phone: string } {
  nextContact++;
  return { email: `person${nextContact}@example.com`, phone: `98${String(nextContact).padStart(8, '0')}` };
}

async function registerWith(username: string, email: string, phone: string): Promise<Reply> {
  return call('POST', '/auth/register', undefined, {
    username,
    password: PASSWORD,
    acceptTerms: true,
    emailVerificationId: await confirm('email', email),
    phoneVerificationId: await confirm('phone', phone),
  });
}

async function register(username: string): Promise<TestUser> {
  const { email, phone } = newContact();
  return (await registerWith(username, email, phone)).data;
}

/** A request with extra headers (the Android app's X-Client / X-App-Version / X-Device). */
async function callWithHeaders(method: string, route: string, token: string | undefined, body: unknown, headers: Record<string, string>): Promise<Reply> {
  const res = await fetch(API + route, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json', ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const type = res.headers.get('content-type') ?? '';
  if (type.includes('json')) return { status: res.status, json: true, data: await res.json() };
  return { status: res.status, json: false, data: Buffer.from(await res.arrayBuffer()) };
}

// The activity log behind admin → Testers (services/activityLog.ts).
async function activityChecks(): Promise<void> {
  const ADMIN = 'test-admin:alice';
  const APP = { 'X-Client': 'android', 'X-App-Version': '2.5', 'X-Device': 'OPPO CPH1955' };
  const { email, phone } = newContact();
  const tracy = (await registerWith('tracy', email, phone)).data as TestUser;
  const today = indiaDay(new Date());
  const day = () => prisma.userActiveDay.findUniqueOrThrow({ where: { userId_day: { userId: tracy.userId, day: today } } });

  let events = await prisma.signInEvent.findMany({ where: { userId: tracy.userId } });
  check('a sign-up is recorded, from the website', events.length === 1 && events[0].method === 'signup' && events[0].client === 'web', events);
  let r = await callWithHeaders('POST', '/auth/login', undefined, { identifier: 'tracy', password: PASSWORD }, APP);
  events = await prisma.signInEvent.findMany({ where: { userId: tracy.userId }, orderBy: { at: 'desc' } });
  check('a sign-in from the app is recorded with its version and device',
    r.status === 200 && events.length === 2 && events[0].method === 'password' && events[0].client === 'android'
      && events[0].appVersion === '2.5' && events[0].device === 'OPPO CPH1955', events);
  await callWithHeaders('POST', '/auth/login', undefined, { identifier: 'tracy', password: PASSWORD }, { 'User-Agent': 'okhttp/4.12.0' });
  events = await prisma.signInEvent.findMany({ where: { userId: tracy.userId }, orderBy: { at: 'desc' } });
  check('the app before 2.5 (no headers) is still told apart by its HTTP client', events[0].client === 'android' && events[0].appVersion === null, events[0]);
  await callWithHeaders('POST', '/auth/login', undefined, { identifier: 'tracy', password: 'wrong-password-1' }, APP);
  check('a failed sign-in is not recorded', (await prisma.signInEvent.count({ where: { userId: tracy.userId } })) === 3);

  r = await callWithHeaders('POST', '/auth/heartbeat', tracy.token, { seconds: 60 }, APP);
  let d = await day();
  check('a heartbeat adds time and starts a visit, with the client',
    r.status === 200 && d.seconds === 60 && d.opens === 1 && d.client === 'android' && d.appVersion === '2.5'
      && d.device === 'OPPO CPH1955' && d.firstAt !== null && d.lastAt !== null, d);
  await callWithHeaders('POST', '/auth/heartbeat', tracy.token, { seconds: 60 }, APP);
  d = await day();
  check('the next beat a minute later is the same visit', d.seconds === 120 && d.opens === 1, d);
  await prisma.userActiveDay.update({ where: { userId_day: { userId: tracy.userId, day: today } }, data: { lastAt: new Date(Date.now() - 11 * 60 * 1000) } });
  await callWithHeaders('POST', '/auth/heartbeat', tracy.token, { seconds: 500 }, { 'X-Client': 'web' });
  d = await day();
  check('after more than 10 minutes away it is a new visit, and a beat counts 2 minutes at most',
    d.seconds === 240 && d.opens === 2 && d.client === 'web' && d.appVersion === '2.5', d);
  check('an unknown X-Client is not trusted',
    (await callWithHeaders('POST', '/auth/heartbeat', tracy.token, { seconds: 1 }, { 'X-Client': 'hacker' })).status === 200
      && (await day()).client === 'web');

  // ── admin → Testers ──
  check('members cannot see the report', (await call('GET', '/admin/testers', tracy.token)).status === 401);
  r = await call('GET', '/admin/testers', ADMIN);
  let row = r.data.rows?.find((x: { id: string }) => x.id === tracy.userId);
  check('the report covers the last 14 days, ending today, and lists tracy',
    r.status === 200 && r.data.days.length === 14 && r.data.days[13] === today && !!row, r.data.days);
  check('her row adds up',
    row?.activeDays === 1 && row?.totalSeconds === 241 && row?.opens === 2 && row?.signIns === 3 && row?.perDay[13] === 241
      && row?.perDay[0] === null && row?.client === 'web' && row?.isTester === false && !!row?.lastSeenAt, row);
  check('only testers: nobody is marked yet',
    (await call('GET', '/admin/testers?testers=1', ADMIN)).data.rows.every((x: { isTester: boolean }) => x.isTester));
  check('marking her as a tester is logged',
    (await call('POST', `/admin/users/${tracy.userId}/tester`, ADMIN, { isTester: true })).data.isTester === true
      && (await prisma.adminAction.count({ where: { action: 'user.tester', targetId: tracy.userId } })) === 1);
  r = await call('GET', '/admin/testers?testers=1', ADMIN);
  check('only testers: just her', r.data.rows.length === 1 && r.data.rows[0].id === tracy.userId, r.data.rows);
  const quiet = await register('quietone');
  await call('POST', `/admin/users/${quiet.userId}/tester`, ADMIN, { isTester: true });
  await prisma.userActiveDay.deleteMany({ where: { userId: quiet.userId } });
  row = (await call('GET', '/admin/testers?testers=1', ADMIN)).data.rows.find((x: { id: string }) => x.id === quiet.userId);
  check('a tester who has not used it shows, with empty days', row?.activeDays === 0 && row?.perDay.every((x: unknown) => x === null), row);
  r = await call('GET', '/admin/testers.csv?testers=1', ADMIN);
  const csv = r.json ? '' : (r.data as Buffer).toString('utf8');
  check('the CSV has the same rows, minutes per day',
    r.status === 200 && csv.startsWith('username,pseudonym,tester,') && csv.includes(`min_${today}`)
      && /\ntracy,[^\n]*,yes,[^\n]*,1,4,2,3,/.test(csv), csv.slice(0, 400));
  r = await call('GET', `/admin/users/${tracy.userId}/signins`, ADMIN);
  check('her sign-ins, newest first', r.status === 200 && r.data.signIns.length === 3 && r.data.signIns[2].method === 'signup', r.data);
  check('the account page shows visits and the client per day',
    (await call('GET', `/admin/users/${tracy.userId}`, ADMIN)).data.activeDays[0]?.opens === 2);

  // ── kept 60 days, and gone with the account ──
  const old = new Date(Date.now() - 61 * 24 * 60 * 60 * 1000);
  await prisma.signInEvent.create({ data: { userId: tracy.userId, method: 'password', at: old } });
  await prisma.userActiveDay.create({ data: { userId: tracy.userId, day: indiaDay(old), seconds: 30 } });
  await call('POST', '/admin/recalculate', ADMIN);
  check('the hourly sweep removes sign-ins and days older than 60 days, and keeps the rest',
    (await prisma.signInEvent.count({ where: { userId: tracy.userId } })) === 3
      && (await prisma.userActiveDay.count({ where: { userId: tracy.userId } })) === 1);
  check('deleting the account removes its activity log',
    (await call('POST', '/auth/delete', tracy.token, { password: PASSWORD })).status === 200
      && (await prisma.signInEvent.count({ where: { userId: tracy.userId } })) === 0
      && (await prisma.userActiveDay.count({ where: { userId: tracy.userId } })) === 0);
  check('so does the admin deleting one',
    (await call('DELETE', `/admin/users/${quiet.userId}`, ADMIN)).status === 200
      && (await prisma.signInEvent.count({ where: { userId: quiet.userId } })) === 0);
}

async function accountChecks(): Promise<void> {
  // ── sign-up needs a confirmed email address and mobile number ──
  check('sign-up without them is refused',
    (await call('POST', '/auth/register', undefined, { username: 'nobody', password: PASSWORD })).status === 400);
  check('a malformed email is refused',
    (await call('POST', '/auth/verify/start', undefined, { channel: 'email', value: 'not-an-email' })).status === 400);
  check('a number that is not an Indian mobile is refused',
    (await call('POST', '/auth/verify/phone', undefined, { idToken: 'test-phone:+14155552671' })).status === 400);
  check('a Firebase token that is not genuine is refused',
    [400, 503].includes((await call('POST', '/auth/verify/phone', undefined, { idToken: 'not-a-token' })).status));
  check('the server sends no SMS itself',
    (await call('POST', '/auth/verify/start', undefined, { channel: 'phone', value: '9876543210' })).status === 400);

  let r = await call('POST', '/auth/verify/start', undefined, { channel: 'email', value: 'wrong.codes@example.com' });
  const wrongId: string = r.data.verificationId;
  check('a new code cannot be asked for straight away',
    (await call('POST', '/auth/verify/start', undefined, { channel: 'email', value: 'Wrong.Codes@example.com' })).status === 429);
  const right = await codeFor(wrongId);
  const wrong = right === '000000' ? '111111' : '000000';
  r = await call('POST', '/auth/verify/check', undefined, { verificationId: wrongId, code: wrong });
  check('a wrong code is refused and says how many tries are left', r.status === 400 && /4 tries left/.test(r.data.error), r.data);
  for (let i = 0; i < 4; i++) r = await call('POST', '/auth/verify/check', undefined, { verificationId: wrongId, code: wrong });
  check('after five wrong codes even the right one is refused',
    (await call('POST', '/auth/verify/check', undefined, { verificationId: wrongId, code: right })).status === 410);

  const asha = newContact();
  const ashaEmail = 'asha.k@gmail.com';
  r = await registerWith('asha', ashaEmail, asha.phone);
  check('sign-up with both confirmed works', r.status === 201 && r.data.needsContact === false, r.data);
  const ashaToken: string = r.data.token;
  const stored = await prisma.user.findUniqueOrThrow({ where: { username: 'asha' } });
  check('only fingerprints are stored, not the email or number',
    /^[0-9a-f]{64}$/.test(stored.emailHash ?? '') && /^[0-9a-f]{64}$/.test(stored.phoneHash ?? '')
      && !JSON.stringify(stored).includes('asha.k') && !JSON.stringify(stored).includes(asha.phone));
  check('the mobile number is also kept, encrypted, for officers', openContact(stored.phoneSealed) === `91${asha.phone}`,
    stored.phoneSealed);
  check('the same email in another form cannot sign up again',
    (await registerWith('asha2', 'Asha.K+second@GMAIL.com', newContact().phone)).status === 409);
  check('the same mobile number in another form cannot sign up again',
    (await registerWith('asha3', newContact().email, `+91 ${asha.phone.slice(0, 5)} ${asha.phone.slice(5)}`)).status === 409);
  const reused = await confirm('email', newContact().email);
  await call('POST', '/auth/register', undefined, {
    username: 'once', password: PASSWORD, acceptTerms: true, emailVerificationId: reused, phoneVerificationId: await confirm('phone', newContact().phone),
  });
  check('a confirmation is used up by the sign-up it was for',
    (await call('POST', '/auth/register', undefined, {
      username: 'twice', password: PASSWORD, acceptTerms: true, emailVerificationId: reused, phoneVerificationId: await confirm('phone', newContact().phone),
    })).status === 400);
  r = await call('POST', '/auth/register', undefined, {
    username: 'no_terms', password: PASSWORD,
    emailVerificationId: await confirm('email', newContact().email), phoneVerificationId: await confirm('phone', newContact().phone),
  });
  check('sign-up without agreeing to the terms of use is refused', r.status === 400 && /terms/.test(r.data.error), r.data);
  check('a new account has agreed to them',
    (await prisma.user.findUniqueOrThrow({ where: { username: 'asha' } })).termsAcceptedAt !== null
      && (await call('GET', '/auth/me', ashaToken)).data.termsAccepted === true);
  check('a username of digits only is refused', (await registerWith('9876501234', newContact().email, newContact().phone)).status === 400);

  // ── sign in with any of the three ──
  for (const [how, identifier] of [['username', 'asha'], ['email', 'ASHA.K@gmail.com'], ['mobile number', `0${asha.phone}`]]) {
    r = await call('POST', '/auth/login', undefined, { identifier, password: PASSWORD });
    check(`sign in with the ${how}`, r.status === 200 && r.data.username === 'asha', r.data);
  }
  check('a wrong password with the email is refused',
    (await call('POST', '/auth/login', undefined, { identifier: ashaEmail, password: 'wrong-password' })).status === 401);

  // ── password reset with a code ──
  await sleep(2100);
  r = await call('POST', '/auth/reset', undefined, {
    channel: 'phone', verificationId: await confirm('phone', asha.phone), newPassword: 'reset-password-1',
  });
  check('a code to the mobile number resets the password', r.status === 200 && r.data.username === 'asha', r.data);
  check('the new token works and the old one does not',
    (await call('GET', '/groups', r.data.token)).status === 200 && (await call('GET', '/groups', ashaToken)).status === 401);
  check('the new password signs in',
    (await call('POST', '/auth/login', undefined, { identifier: ashaEmail, password: 'reset-password-1' })).status === 200);
  check('a reset for an address no account uses is refused',
    (await call('POST', '/auth/reset', undefined, {
      channel: 'email', verificationId: await confirm('email', 'stranger@example.com'), newPassword: 'reset-password-2',
    })).status === 404);

  // ── an account from before contact details were required ──
  await prisma.user.create({ data: { username: 'oldtimer', pseudonym: 'Voice-OLDTIMER', passwordHash: await bcrypt.hash(PASSWORD, 4) } });
  r = await call('POST', '/auth/login', undefined, { username: 'oldtimer', password: PASSWORD });
  check('an older account signs in and is told to add its details', r.status === 200 && r.data.needsContact === true, r.data);
  const oldToken: string = r.data.token;
  r = await call('GET', '/groups', oldToken);
  check('until then the site refuses it', r.status === 403 && r.data.code === 'CONTACT_REQUIRED', r.data);
  r = await call('GET', '/auth/me', oldToken);
  check('it can see what is missing', r.status === 200 && r.data.hasEmail === false && r.data.hasPhone === false, r.data);
  const old = newContact();
  check('it cannot take an email another account has',
    (await call('POST', '/auth/contact', oldToken, {
      emailVerificationId: await confirm('email', ashaEmail), phoneVerificationId: await confirm('phone', old.phone),
    })).status === 409);
  await sleep(2100);
  r = await call('POST', '/auth/contact', oldToken, {
    emailVerificationId: await confirm('email', old.email), phoneVerificationId: await confirm('phone', old.phone),
  });
  check('with its own details added it can use the site',
    r.status === 200 && r.data.needsContact === false && (await call('GET', '/groups', oldToken)).status === 200, r.data);
  check('the details cannot be changed afterwards',
    (await call('POST', '/auth/contact', oldToken, { emailVerificationId: await confirm('email', newContact().email) })).status === 409);

  // ── a member deletes their own account ──
  const leaving = newContact();
  const quitter: TestUser = (await registerWith('leaving_user', leaving.email, leaving.phone)).data;
  await prisma.post.create({ data: { originalContent: 'Mine.', redactedContent: 'Mine.', ocUserId: quitter.userId } });
  check('deleting with a wrong password is refused',
    (await call('POST', '/auth/delete', quitter.token, { password: 'not-the-password' })).status === 400
      && (await prisma.user.count({ where: { id: quitter.userId } })) === 1);
  check('a member deletes their own account and its posts',
    (await call('POST', '/auth/delete', quitter.token, { password: PASSWORD })).status === 200
      && (await prisma.user.count({ where: { id: quitter.userId } })) === 0
      && (await prisma.post.count({ where: { ocUserId: quitter.userId } })) === 0);
  check('its token stops working', (await call('GET', '/auth/me', quitter.token)).status === 401);
  check('its email and mobile can sign up again',
    (await registerWith('came_back', leaving.email, leaving.phone)).status === 201);

  // The users above are not part of the group checks that follow.
  await prisma.groupMember.deleteMany();
  await prisma.group.deleteMany();
  await prisma.user.deleteMany();
}

async function run(): Promise<void> {
  check('health answers, database included', (await call('GET', '/health')).status === 200);
  await accountChecks();
  await activityChecks();

  // ── groups are assigned ──
  const users: TestUser[] = [];
  for (let i = 1; i <= 6; i++) users.push(await register(`user_${i}`));
  const [u1, u2, u3, u4, u5, u6] = users;
  const memberships = await prisma.groupMember.groupBy({ by: ['userId'], _count: { _all: true } });
  check('every new account is in exactly one group', memberships.length === 6 && memberships.every((m) => m._count._all === 1));
  check('creating a group is not possible', (await call('POST', '/groups', u1.token, { name: 'mine' })).status === 404);

  // Three groups of two, so that the rest of the test knows who is where.
  await prisma.groupMember.deleteMany();
  await prisma.group.deleteMany();
  const groups: Record<string, string> = {};
  for (const [name, members] of [['A', [u1, u2]], ['B', [u3, u4]], ['C', [u5, u6]]] as const) {
    const group = await prisma.group.create({ data: { name: `Group ${name}` } });
    groups[name] = group.id;
    for (const u of members) await prisma.groupMember.create({ data: { groupId: group.id, userId: u.userId } });
  }
  const membersOf = (groupId: string) => (groupId === groups.B ? [u3, u4] : [u5, u6]);

  // ── posting ──
  const text = 'My manager Ravi Kumar at Sunrise Textiles took my phone 9876543210 on the night shift.';
  let r = await call('POST', '/posts/preview', u1.token, { content: text });
  check('preview shows the redacted text and saves nothing',
    r.status === 200 && !/Ravi|Kumar|Sunrise|9876543210/.test(r.data.redactedContent) && (await prisma.post.count()) === 0, r.data);
  check('the AI ran with the patterns', r.data.aiChecked === true, r.data);
  r = await call('POST', '/posts/preview', u1.token, { content: 'my neighbour ravi shouts at us every single night.' });
  check('the AI hides what the patterns miss', r.status === 200 && r.data.aiChecked === true
    && r.data.redactedContent === 'my neighbour [NAME REDACTED] shouts at us every single night.', r.data);
  const down = 'My manager Ravi Kumar shouts at us every night (redactor-down).';
  r = await call('POST', '/posts/preview', u1.token, { content: down });
  check('without the AI the patterns still run, and the preview says so',
    r.status === 200 && r.data.aiChecked === false && !/Ravi|Kumar/.test(r.data.redactedContent), r.data);
  r = await call('POST', '/posts', u1.token, { content: down });
  check('a post previewed with the AI is not saved without it', r.status === 503 && r.data.previewAgain === true
    && (await prisma.post.count()) === 0, r.data);
  check('the warm-up call answers at once', (await call('POST', '/posts/warm', u1.token)).status === 200);
  check('a post over 5,000 characters is refused', (await call('POST', '/posts', u1.token, { content: 'x'.repeat(5001) })).status === 400);
  check('an unknown type of threat is refused',
    (await call('POST', '/posts', u1.token, { content: text, category: 'nonsense' })).status === 400 && (await prisma.post.count()) === 0);
  r = await call('POST', '/posts', u1.token, { content: text, category: 'workplace' });
  check('a post goes to one group its author is not in', r.status === 201 && r.data.groupId !== groups.A, r.data);
  check('it keeps the type of threat its author chose', r.data.category === 'workplace', r.data);
  const postId: string = r.data.id;
  const firstGroup: string = r.data.groupId;
  const [reader, second] = membersOf(firstGroup);
  const [outsider] = membersOf(firstGroup === groups.B ? groups.C : groups.B);

  r = await call('GET', '/posts/mine', u1.token);
  check('the author finds it under their own posts', r.status === 200 && r.data.length === 1 && r.data[0].id === postId
    && r.data[0].category === 'workplace', r.data);
  check('nobody else has it under theirs', (await call('GET', '/posts/mine', reader.token)).data.length === 0);

  // ── who can read ──
  r = await call('GET', `/posts/${postId}`, reader.token);
  check('a member reads it and is not told who wrote it',
    r.status === 200 && r.data.isAuthor === false && !JSON.stringify(r.data).includes(u1.userId), r.data);
  for (const route of [`/posts/${postId}`, `/posts/${postId}/comments`, `/posts/${postId}/strip`, `/push/${postId}/status`, `/weightage/${postId}`, `/groups/${firstGroup}`, `/groups/${firstGroup}/chat`]) {
    check(`someone outside the group is refused: ${route.replace(postId, ':id').replace(firstGroup, ':group')}`,
      (await call('GET', route, outsider.token)).status === 403);
  }
  r = await call('GET', `/posts/${postId}`, u1.token);
  check('the author reads their own post', r.status === 200 && r.data.isAuthor === true && r.data.firstLook === 'used', r.data);
  check('the author sees it has passed no group, is in one, and arrived when it was posted',
    r.data.journey?.groupsPassed === 0 && r.data.journey?.inGroups === 1
      && Math.abs(Date.parse(r.data.journey.arrivedAt) - Date.parse(r.data.createdAt)) < 1000, r.data.journey);
  check('a member is not sent the journey', (await call('GET', `/posts/${postId}`, reader.token)).data.journey === undefined);

  // ── first look and votes ──
  check('no vote before the first look', (await call('POST', `/push/${postId}/vote`, reader.token)).status === 403);
  r = await call('HEAD', `/posts/${postId}/strip`, reader.token);
  check('a HEAD request for the first look is refused and does not open it',
    r.status === 405 && (await prisma.viewRecord.count({ where: { postId, userId: reader.userId } })) === 0, r.status);
  r = await call('GET', `/posts/${postId}/strip`, reader.token);
  check('the first look is a PNG drawn in rows, without the text',
    r.status === 200 && r.json && Buffer.from(r.data.image, 'base64').subarray(1, 4).toString() === 'PNG'
      && Array.isArray(r.data.rows) && r.data.rows.length > 0 && !JSON.stringify(r.data).includes('Sunrise'),
    r.status);
  check('it can be reopened until it is closed', (await call('GET', `/posts/${postId}/strip`, reader.token)).status === 200);
  await call('POST', `/posts/${postId}/strip/done`, reader.token, { reason: 'done' });
  const seen = await prisma.viewRecord.findFirstOrThrow({ where: { postId, userId: reader.userId } });
  check('"Done reading" counts as having gone through the post', !!seen.completedAt && !!seen.redactedSeenAt);
  check('the day of use is recorded', (await prisma.userActiveDay.count({ where: { userId: reader.userId } })) === 1);

  // ── members see pseudonyms only, never usernames or account ids ──
  const readerPseudonym = (await prisma.user.findUniqueOrThrow({ where: { id: reader.userId } })).pseudonym;
  const leaks = (data: unknown, ...who: TestUser[]) =>
    who.some((u) => JSON.stringify(data).includes(u.username) || JSON.stringify(data).includes(u.userId));
  r = await call('POST', `/posts/${postId}/comments`, reader.token, { content: 'Seen this too.' });
  check('a new comment shows the pseudonym, not the username', r.status === 201 && r.data.author === readerPseudonym
    && r.data.mine === true && !leaks(r.data, reader), r.data);
  r = await call('GET', `/posts/${postId}/comments`, u1.token);
  check('comments show pseudonyms only', r.status === 200 && r.data.length >= 1 && r.data.every((c: { author: string }) => !!c.author)
    && r.data[r.data.length - 1].mine === false && !leaks(r.data, reader, u1), r.data);
  r = await call('POST', `/groups/${firstGroup}/chat`, reader.token, { content: 'Hello group.' });
  check('a chat message shows the pseudonym, not the username', r.status === 201 && r.data.author === readerPseudonym
    && r.data.mine === true && !leaks(r.data, reader), r.data);
  r = await call('GET', `/groups/${firstGroup}/chat`, reader.token);
  check('group chat shows pseudonyms only', r.status === 200 && r.data.length >= 1 && !leaks(r.data, reader), r.data);
  r = await call('GET', `/groups/${firstGroup}`, reader.token);
  check('a group does not list its members, and gives the reader their own pseudonym',
    r.status === 200 && r.data.members === undefined && r.data.myPseudonym === readerPseudonym && !leaks(r.data, reader), r.data);
  let groupNow: Reply = { status: 0, json: true, data: null };
  for (let i = 0; i < 20; i++) {
    groupNow = await call('GET', `/groups/${firstGroup}`, reader.token);
    if (groupNow.data?.reviewScore !== null && groupNow.data?.reviewScore !== undefined) break;
    await sleep(100);
  }
  // Two members: the reader went through the post, the other has not yet (and is not late).
  check('the group weight follows at once: reviews and logins',
    groupNow.data.reviewScore === 1 && groupNow.data.loginScore === 1 && groupNow.data.trustScore === 1, groupNow.data);
  check('once closed it is used up', (await call('GET', `/posts/${postId}/strip`, reader.token)).status === 403
    && (await call('GET', `/posts/${postId}`, reader.token)).data.firstLook === 'used');
  check('the author cannot vote', (await call('POST', `/push/${postId}/vote`, u1.token)).status === 403);
  const beforeVote = Date.now();
  r = await call('POST', `/push/${postId}/vote`, reader.token);
  check('one of two votes reaches the threshold and the voter is told the post has moved',
    r.status === 200 && r.data.pushPercentage === 50 && r.data.thresholdReached === true && r.data.moved === true, r.data);

  // No waiting: the post has moved by the time the vote is answered. Only one group is free
  // (the author's is excluded), so however far the push could reach, it goes there.
  let holding = await groupsHolding(postId);
  let moved = await prisma.post.findUniqueOrThrow({ where: { id: postId } });
  check('the vote moves the post at once, to the only group it may go to',
    holding.length === 1 && holding[0] !== firstGroup && holding[0] !== groups.A, holding);
  check('the vote that came too late is refused',
    (await call('POST', `/push/${postId}/vote`, second.token)).status === 403);
  r = await call('GET', `/posts/${postId}`, u1.token);
  check('the author sees one group passed and the time it arrived in the new one',
    r.data.journey?.groupsPassed === 1 && Date.parse(r.data.journey.arrivedAt) >= beforeVote - 1000
      && Date.parse(r.data.journey.arrivedAt) > Date.parse(r.data.createdAt), r.data.journey);
  r = await call('GET', '/posts/mine', u1.token);
  check('and the same in their list', r.data[0]._count.history === 1 && Date.parse(r.data[0].arrivedAt) >= beforeVote - 1000, r.data[0]);
  const history = await prisma.postHistory.findMany({ where: { postId } });
  check('the vote share is in its history, with when it arrived, and is its weight',
    history.length === 1 && history[0].groupId === firstGroup && moved.totalWeight === history[0].pushPercentage
      && moved.totalWeight > 0 && history[0].arrivedAt < history[0].movedAt, history);
  check('the group it left can no longer read it', (await call('GET', `/posts/${postId}`, reader.token)).status === 403);

  // ── a post with nowhere to go waits, and moves when a group can take it ──
  // The group it came from loses a member, so it is too small to take the post back.
  const secondGroup = holding[0];
  await prisma.groupMember.deleteMany({ where: { groupId: firstGroup, userId: second.userId } });
  const [nextReader] = membersOf(secondGroup);
  await call('GET', `/posts/${postId}/strip`, nextReader.token);
  r = await call('POST', `/push/${postId}/vote`, nextReader.token);
  check('with no group to go to, the post stays and the voter is told it has not moved',
    r.status === 200 && r.data.thresholdReached === true && r.data.moved === false
      && (await groupsHolding(postId)).join() === secondGroup, r.data);
  check('a vote that changes nothing can be withdrawn',
    (await call('DELETE', `/push/${postId}/vote`, nextReader.token)).status === 200
      && (await call('GET', `/push/${postId}/status`, nextReader.token)).data.voteCount === 0);
  await call('POST', `/push/${postId}/vote`, nextReader.token);

  // The only group with room is the one that lost a member: the new account fills it.
  const newcomer = await register('user_7');
  check('a new account goes to the group with room',
    (await prisma.groupMember.findFirstOrThrow({ where: { userId: newcomer.userId } })).groupId === firstGroup);
  holding = await groupsHolding(postId);
  for (let i = 0; i < 30 && holding.join() !== firstGroup; i++) {
    await sleep(100);
    holding = await groupsHolding(postId);
  }
  moved = await prisma.post.findUniqueOrThrow({ where: { id: postId } });
  check('the waiting post moves as soon as that group is big enough', holding.join() === firstGroup, holding);
  check('the second group is in its history and its share is added to the weight',
    (await prisma.postHistory.count({ where: { postId } })) === 2 && moved.totalWeight === 100, moved.totalWeight);
  check('no votes are left behind', (await prisma.pushVote.count({ where: { postId } })) === 0);

  // ── group weight: a post left unread for over a day counts against a member ──
  const longAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
  await prisma.groupMember.updateMany({ where: { groupId: groups.A }, data: { joinedAt: longAgo } });
  const old = await prisma.post.create({
    data: { originalContent: 'An older post in group A.', redactedContent: 'An older post in group A.', ocUserId: u3.userId, createdAt: longAgo, placements: { create: { groupId: groups.A, arrivedAt: longAgo } } },
  });
  // u1 finished its first look earlier; coming back shows the redacted version.
  await prisma.viewRecord.create({ data: { postId: old.id, userId: u1.userId, completedAt: new Date() } });
  await call('GET', `/posts/${old.id}`, u1.token);
  let weightA: Reply = { status: 0, json: true, data: null };
  for (let i = 0; i < 20; i++) {
    weightA = await call('GET', `/groups/${groups.A}`, u1.token);
    if (weightA.data?.reviewScore === 0.5) break;
    await sleep(100);
  }
  check('one member went through it and one let it sit for days: reviews at half',
    weightA.data.reviewScore === 0.5, weightA.data);
  check('days of use are judged over the days since joining',
    weightA.data.loginScore > 0 && weightA.data.loginScore < 1, weightA.data);

  // ── forwarding to several groups ──
  // Four more groups of two (D to G), so that a push has somewhere to spread.
  const extra: TestUser[] = [];
  for (let i = 1; i <= 8; i++) extra.push(await register(`spread_${i}`));
  await prisma.groupMember.deleteMany({ where: { userId: { in: extra.map((u) => u.userId) } } });
  await prisma.group.deleteMany({ where: { members: { none: {} } } });
  const membersIn = new Map<string, TestUser[]>([[groups.B, [u3, u4]], [groups.C, [u5, u6]]]);
  for (let i = 0; i < 4; i++) {
    const group = await prisma.group.create({ data: { name: `Group ${'DEFG'[i]}` } });
    membersIn.set(group.id, extra.slice(i * 2, i * 2 + 2));
    for (const u of extra.slice(i * 2, i * 2 + 2)) await prisma.groupMember.create({ data: { groupId: group.id, userId: u.userId } });
  }
  // B and C may have changed: whoever is in them now.
  for (const g of [groups.B, groups.C]) {
    const ids = (await prisma.groupMember.findMany({ where: { groupId: g }, select: { userId: true } })).map((m) => m.userId);
    membersIn.set(g, [...users, newcomer].filter((u) => ids.includes(u.userId)));
  }

  r = await call('POST', '/posts', u1.token, { content: 'The night supervisor locks the fire exit during every shift.' });
  const spreadId: string = r.data.id;
  const g0: string = r.data.groupId;
  const [voter, other] = membersIn.get(g0)!;
  // Every other group is weaker except one, which is the best available.
  const others = [...membersIn.keys()].filter((g) => g !== g0);
  const best = others[others.length - 1];
  await prisma.group.updateMany({ where: { id: { in: others } }, data: { trustScore: 0.1 } });
  await prisma.group.update({ where: { id: best }, data: { trustScore: 0.9 } });

  // Both members of g0 go through it, so g0's weight is full: its push reaches 3 groups.
  for (const u of [voter, other]) {
    await call('GET', `/posts/${spreadId}/strip`, u.token);
    await call('POST', `/posts/${spreadId}/strip/done`, u.token, { reason: 'done' });
  }
  r = await call('POST', `/push/${spreadId}/vote`, voter.token);
  holding = await groupsHolding(spreadId);
  check('a full-weight group\'s push reaches 3 groups and the post leaves it',
    r.data.moved === true && holding.length === 3 && !holding.includes(g0) && !holding.includes(groups.A), holding);
  check('with no group better than the pusher, the best-weighted one is among them', holding.includes(best), { best, holding });
  check('the group it left is in its history and its votes are cleared',
    (await prisma.postHistory.count({ where: { postId: spreadId, groupId: g0 } })) === 1
      && (await prisma.pushVote.count({ where: { postId: spreadId } })) === 0);
  check('members of every group holding it can read it',
    (await Promise.all(holding.map((g) => call('GET', `/posts/${spreadId}`, membersIn.get(g)![0].token))))
      .every((x) => x.status === 200 && x.data.groupId !== undefined));
  check('the group it left cannot', (await call('GET', `/posts/${spreadId}`, voter.token)).status === 403);
  check('each group holding it lists it', (await call('GET', `/groups/${holding[0]}`, membersIn.get(holding[0])![0].token))
    .data.currentPosts.some((p: { id: string }) => p.id === spreadId));

  // The author's push: stays where it is, adds as many groups as their weightage allows,
  // but never past five at once.
  r = await call('POST', `/push/${spreadId}/manual`, u1.token);
  const afterManual = await groupsHolding(spreadId);
  check('the author\'s push adds groups and keeps the ones it was in',
    r.status === 200 && r.data.groupsAdded >= 1 && holding.every((g) => afterManual.includes(g))
      && afterManual.length === holding.length + r.data.groupsAdded && afterManual.length <= 5, { r: r.data, afterManual });
  check('it does not say which groups', r.data.newGroupId === undefined && !JSON.stringify(r.data).includes(afterManual[0]));
  check('a second push within 24 hours is refused', (await call('POST', `/push/${spreadId}/manual`, u1.token)).status === 429);
  r = await call('GET', `/posts/${spreadId}`, u1.token);
  check('the author sees how many groups hold it now', r.data.journey?.inGroups === afterManual.length && r.data.journey?.groupsPassed === 1, r.data.journey);
  // The author's map: groups by name and weight, where it has been and where it is, and who sent it.
  r = await call('GET', `/posts/${spreadId}/map`, u1.token);
  const groupName = new Map((await prisma.group.findMany({ select: { id: true, name: true } })).map((g) => [g.id, g.name]));
  const mapNode = (g: string) => r.data.nodes?.find((n: { name: string }) => n.name === groupName.get(g));
  const keyOf = (g: string) => mapNode(g)?.key;
  const edgeSet = new Set((r.data.edges ?? []).map((e: { from: string; to: string; by: string }) => `${e.from}>${e.to}:${e.by}`));
  check('the author\'s map marks the group it passed through and the ones reading it now',
    r.status === 200 && mapNode(g0)?.passed === true && mapNode(g0)?.current === afterManual.includes(g0)
      && afterManual.every((g) => mapNode(g)?.current === true && typeof mapNode(g)?.weight === 'number'
        && !Number.isNaN(Date.parse(mapNode(g)?.arrivedAt))), r.data);
  check('its edges: posted into the first group, that group\'s push, the author\'s push',
    edgeSet.has(`you>${keyOf(g0)}:start`)
      && holding.every((g) => edgeSet.has(`${keyOf(g0)}>${keyOf(g)}:group`))
      && afterManual.filter((g) => !holding.includes(g)).every((g) => edgeSet.has(`you>${keyOf(g)}:author`)), [...edgeSet]);
  check('the map shows groups by name only: no members, no counts, no group ids',
    !/username|members|_count/.test(JSON.stringify(r.data)) && [...groupName.keys()].every((id) => !JSON.stringify(r.data).includes(id)));
  const authorGroups = (await prisma.groupMember.findMany({ where: { userId: u1.userId }, select: { groupId: true } })).map((m) => m.groupId);
  check('every group is on the map; the author\'s own are marked and cannot get it',
    r.data.nodes.length === groupName.size
      && authorGroups.length > 0 && authorGroups.every((g) => mapNode(g)?.own === true && mapNode(g)?.eligible === false), r.data.nodes);
  check('the map counts the groups covered in this round',
    r.data.round === 1 && r.data.coveredGroups === afterManual.length + 1 && r.data.eligibleGroups >= r.data.coveredGroups, r.data);
  check('nobody but the author gets the map', (await call('GET', `/posts/${spreadId}/map`, membersIn.get(afterManual[0])![0].token)).status === 403);
  // Fill it to five, then the author's push has no room left.
  const free = others.filter((g) => !afterManual.includes(g) && g !== g0);
  for (const g of free.slice(0, 5 - afterManual.length)) await prisma.postPlacement.create({ data: { postId: spreadId, groupId: g } });
  await prisma.post.update({ where: { id: spreadId }, data: { lastManualPushAt: new Date(Date.now() - 25 * 3_600_000) } });
  r = await call('POST', `/push/${spreadId}/manual`, u1.token);
  check('a post in five groups cannot be pushed into more', (await groupsHolding(spreadId)).length === 5 && r.status === 409, r.data);

  // ── forwarding in cycles ──
  // A post that has been to every eligible group but one goes to that one first; after that, a
  // new cycle opens the others again.
  const everyone = [...users, newcomer, ...extra];
  const membersOf2 = async (g: string) => (await prisma.groupMember.findMany({ where: { groupId: g }, select: { userId: true } }))
    .map((m) => everyone.find((u) => u.userId === m.userId)).filter((u): u is TestUser => !!u);
  const pushFrom = async (postIdToPush: string, g: string) => {
    const [first] = await membersOf2(g);
    await call('GET', `/posts/${postIdToPush}/strip`, first.token);
    await call('POST', `/posts/${postIdToPush}/strip/done`, first.token, { reason: 'done' });
    return call('POST', `/push/${postIdToPush}/vote`, first.token);
  };
  r = await call('POST', '/posts', u1.token, { content: 'The canteen serves food past its expiry date every single week.' });
  const cycleId: string = r.data.id;
  const startGroup: string = r.data.groupId;
  const u1Groups = new Set((await prisma.groupMember.findMany({ where: { userId: u1.userId }, select: { groupId: true } })).map((m) => m.groupId));
  const eligibleNow = (await prisma.groupMember.groupBy({ by: ['groupId'], _count: { _all: true } }))
    .filter((c) => c._count._all >= 2 && !u1Groups.has(c.groupId)).map((c) => c.groupId);
  const lastFresh = eligibleNow.find((g) => g !== startGroup)!;
  const seenBefore = eligibleNow.filter((g) => g !== startGroup && g !== lastFresh);
  for (const g of seenBefore) {
    await prisma.postHistory.create({ data: { postId: cycleId, groupId: g, pushPercentage: 0, arrivedBy: 'group', fromGroupId: startGroup } });
  }
  r = await pushFrom(cycleId, startGroup);
  let cycleHolding = await groupsHolding(cycleId);
  let cyclePost = await prisma.post.findUniqueOrThrow({ where: { id: cycleId } });
  check('a push goes first to the group the post has not reached in this cycle',
    r.data.moved === true && cycleHolding.includes(lastFresh), { holding: cycleHolding, lastFresh });
  check('more groups than that only by starting a new cycle',
    cycleHolding.length === 1
      ? cyclePost.cycleStartedAt === null
      : cyclePost.cycleStartedAt !== null && cycleHolding.filter((g) => g !== lastFresh).every((g) => seenBefore.includes(g)),
    { holding: cycleHolding, cycleStartedAt: cyclePost.cycleStartedAt });
  const beforeSecond = new Set(cycleHolding);
  r = await pushFrom(cycleId, lastFresh);
  cycleHolding = await groupsHolding(cycleId);
  cyclePost = await prisma.post.findUniqueOrThrow({ where: { id: cycleId } });
  const added = cycleHolding.filter((g) => !beforeSecond.has(g));
  check('once every eligible group has had it, it goes round again',
    r.data.moved === true && added.length >= 1 && added.every((g) => seenBefore.includes(g) || g === startGroup)
      && cyclePost.cycleStartedAt !== null, { added, cycleStartedAt: cyclePost.cycleStartedAt });
  r = await call('GET', `/posts/${cycleId}/map`, u1.token);
  check('the map shows round 2 once every eligible group has had it',
    cyclePost.cycle === 2 && r.data.round === 2 && r.data.coveredGroups <= r.data.eligibleGroups
      && r.data.nodes.filter((n: { covered: boolean; eligible: boolean }) => n.covered && n.eligible).length === r.data.coveredGroups, r.data);

  // ── pseudonyms ──
  const u1Me = (await call('GET', '/auth/me', u1.token)).data;
  check('every member has a pseudonym', /^Voice-[A-Z0-9]{8}$/.test(u1Me.pseudonym) && u1Me.pseudonym !== u1.username, u1Me);
  const holderGroup = cycleHolding[0];
  const holder = (await membersOf2(holderGroup))[0];
  r = await call('GET', `/posts/${cycleId}`, holder.token);
  check('a group sees the author\'s pseudonym, not their username',
    r.status === 200 && r.data.author === u1Me.pseudonym && !JSON.stringify(r.data).includes(u1.username), r.data);
  r = await call('GET', `/groups/${holderGroup}`, holder.token);
  check('and on the group page', r.data.currentPosts.find((p: { id: string }) => p.id === cycleId)?.author === u1Me.pseudonym);

  // ── the common page ──
  const spreadPost = await prisma.post.findUniqueOrThrow({ where: { id: spreadId } });
  check('a post that has reached 20% of the eligible groups is listed',
    spreadPost.listedAt !== null && spreadPost.reachedGroups / spreadPost.eligibleGroups >= 0.2 && spreadPost.spreadScore > 0, spreadPost);
  const allPosts = await prisma.post.findMany({ select: { listedAt: true, reachedGroups: true, eligibleGroups: true } });
  check('no post is listed before it reaches 20%',
    allPosts.every((p) => p.listedAt === null || (p.eligibleGroups > 0 && p.reachedGroups / p.eligibleGroups >= 0.2)), allPosts);
  // Under 20%: one group of more than five.
  const quiet = await prisma.post.create({
    data: { originalContent: 'Quiet post original.', redactedContent: 'Quiet post.', ocUserId: u2.userId, placements: { create: { groupId: startGroup } } },
  });
  await prisma.post.update({ where: { id: spreadId }, data: { spreadScore: 50 } });
  await prisma.post.update({ where: { id: cycleId }, data: { spreadScore: 0.001 } });
  r = await call('GET', '/common', newcomer.token);
  const listedIds = (r.data.posts ?? []).map((p: { id: string }) => p.id);
  const listedSpread = r.data.posts?.find((p: { id: string }) => p.id === spreadId);
  check('every member sees the common page, fastest spreading first',
    r.status === 200 && listedIds.indexOf(spreadId) === 0 && listedIds.includes(cycleId) && !listedIds.includes(quiet.id)
      && listedSpread?.rank === 1, listedIds);
  check('with the redacted version and the author\'s pseudonym only',
    listedSpread?.author === u1Me.pseudonym && typeof listedSpread?.redactedContent === 'string'
      && listedSpread?.originalContent === undefined && !JSON.stringify(r.data).includes(u1.username)
      && typeof listedSpread?.listedAfterMs === 'number', listedSpread);
  check('nobody signed out sees it', (await call('GET', '/common')).status === 401);

  // ── the top posts page: 40% of the groups, heaviest first ──
  const tops = await prisma.post.findMany({ select: { listedAt: true, topListedAt: true, reachedGroups: true, eligibleGroups: true } });
  check('no post is on the top posts page before it reaches 40%, or without being on the common page',
    tops.every((p) => p.topListedAt === null || (p.listedAt !== null && p.reachedGroups / p.eligibleGroups >= 0.4)), tops);
  const saved = await prisma.post.findMany({ where: { id: { in: [spreadId, cycleId] } }, select: { id: true, totalWeight: true, topListedAt: true } });
  // The cycle post reached 40% when it was listed, the spread post now. Other posts may be on the
  // page too; only these two (and the quiet one, which is not on the common page) are compared.
  const cycleListedAt = (await prisma.post.findUniqueOrThrow({ where: { id: cycleId } })).listedAt!;
  await prisma.post.update({ where: { id: spreadId }, data: { topListedAt: new Date(), totalWeight: 1 } });
  await prisma.post.update({ where: { id: cycleId }, data: { topListedAt: cycleListedAt, totalWeight: 5 } });
  await prisma.post.update({ where: { id: quiet.id }, data: { topListedAt: new Date(), totalWeight: 9 } });
  const ours = (ids: string[]) => ids.filter((id) => id === spreadId || id === cycleId || id === quiet.id);
  const topIds = async (token: string, path = '/common/top') =>
    ours(((await call('GET', path, token)).data.posts ?? []).map((p: { id: string }) => p.id));
  r = await call('GET', '/common/top', newcomer.token);
  const topCycle = r.data.posts?.find((p: { id: string }) => p.id === cycleId);
  check('every member sees the top posts page, heaviest first',
    r.status === 200 && JSON.stringify(ours(r.data.posts.map((p: { id: string }) => p.id))) === JSON.stringify([cycleId, spreadId])
      && topCycle?.rank < r.data.posts.find((p: { id: string }) => p.id === spreadId)?.rank && topCycle?.author === u1Me.pseudonym && topCycle?.originalContent === undefined
      && typeof topCycle?.topListedAfterMs === 'number', r.data);
  await prisma.post.update({ where: { id: spreadId }, data: { totalWeight: 5 } });
  check('at equal weight, the one that reached 40% most recently goes first',
    JSON.stringify(await topIds(newcomer.token)) === JSON.stringify([spreadId, cycleId]));
  check('officers see it too, and nobody signed out',
    JSON.stringify(await topIds('test-officer:officer-1', '/common/officer/top')) === JSON.stringify([spreadId, cycleId])
      && (await call('GET', '/common/top')).status === 401 && (await call('GET', '/common/officer/top', u1.token)).status === 401);
  for (const p of saved) await prisma.post.update({ where: { id: p.id }, data: { totalWeight: p.totalWeight, topListedAt: p.topListedAt } });
  await prisma.post.update({ where: { id: quiet.id }, data: { topListedAt: null, totalWeight: 0 } });
  r = await call('GET', '/common/officer', 'test-officer:officer-1');
  const officerSpread = r.data.posts?.find((p: { id: string }) => p.id === spreadId);
  check('an officer sees both versions', r.status === 200 && officerSpread?.originalContent === spreadPost.originalContent
    && officerSpread?.redactedContent === spreadPost.redactedContent && officerSpread?.author === u1Me.pseudonym, officerSpread);
  check('a member\'s token is not an officer\'s', (await call('GET', '/common/officer', u1.token)).status === 401
    && (await call('GET', '/common/officer')).status === 401);
  // The common page by type of threat.
  await prisma.post.update({ where: { id: spreadId }, data: { category: 'official' } });
  const idsFor = async (path: string, token: string) => ((await call('GET', path, token)).data.posts ?? [])
    .map((p: { id: string; category: string | null }) => `${p.id}:${p.category}`);
  check('the common page lists one type of threat when asked',
    JSON.stringify(await idsFor('/common?category=official', newcomer.token)) === JSON.stringify([`${spreadId}:official`])
      && (await idsFor('/common?category=street', newcomer.token)).length === 0
      && (await idsFor('/common?category=nonsense', newcomer.token)).length === listedIds.length
      && JSON.stringify(await idsFor('/common/officer?category=official', 'test-officer:officer-1'))
        === JSON.stringify([`${spreadId}:official`]));

  // ── complaints about the police: officers get the redacted version only, unless the author allows ──
  const officerView = async (token: string) => ((await call('GET', '/common/officer', token)).data.posts ?? [])
    .find((p: { id: string }) => p.id === spreadId);
  const u1Number = openContact((await prisma.user.findUniqueOrThrow({ where: { id: u1.userId } })).phoneSealed);
  await prisma.post.update({ where: { id: spreadId }, data: { subcategory: 'other', originalContent: 'The tahsildar took a bribe from me.' } });
  let officerSaw = await officerView('test-officer:officer-1');
  check('an officer sees the original, pseudonym and mobile number of any other post',
    officerSaw?.protected === false && officerSaw?.originalContent === 'The tahsildar took a bribe from me.' && officerSaw?.author === u1Me.pseudonym
      && /^91\d{10}$/.test(u1Number ?? '') && officerSaw?.contactNumber === `+${u1Number}` && officerSaw?.request === null, officerSaw);
  const memberPage = (await call('GET', '/common', newcomer.token)).data;
  check('members never get the number or the original',
    !JSON.stringify(memberPage).includes(u1Number!)
      && memberPage.posts.every((p: { originalContent?: string; contactNumber?: string }) => p.originalContent === undefined && p.contactNumber === undefined));
  r = await call('POST', `/common/officer/${spreadId}/request`, 'test-officer:officer-1');
  check('there is nothing to ask for on a post that is not about the police', r.status === 400, r.data);
  await prisma.post.update({ where: { id: spreadId }, data: { originalContent: 'The constable hit me at the station.' } });
  officerSaw = await officerView('test-officer:officer-1');
  check('a post whose words mention the police is protected, whatever its type',
    officerSaw?.protected === true && officerSaw?.originalContent === undefined && officerSaw?.author === null && officerSaw?.contactNumber === undefined
      && typeof officerSaw?.redactedContent === 'string' && officerSaw?.request === null, officerSaw);
  await prisma.post.update({ where: { id: spreadId }, data: { subcategory: 'police', originalContent: 'An official took a bribe from me.' } });
  officerSaw = await officerView('test-officer:officer-1');
  const officerPage = JSON.stringify((await call('GET', '/common/officer', 'test-officer:officer-1')).data);
  check('and one filed under "Police or law enforcement"',
    officerSaw?.protected === true && officerSaw?.author === null && !officerPage.includes('An official took a bribe')
      && !JSON.stringify(officerSaw).includes(u1Number!) && !JSON.stringify(officerSaw).includes(u1Me.pseudonym), officerSaw);
  check('members still see it as before',
    (await call('GET', '/common', newcomer.token)).data.posts.find((p: { id: string }) => p.id === spreadId)?.author === u1Me.pseudonym);
  check('only an officer can ask', (await call('POST', `/common/officer/${spreadId}/request`, u1.token)).status === 401
    && (await call('POST', '/common/officer/no-such-post/request', 'test-officer:officer-1')).status === 404);
  r = await call('POST', `/common/officer/${spreadId}/request`, 'test-officer:officer-1');
  check('an officer asks the author', r.status === 201 && r.data.request === 'pending', r.data);
  check('asking again changes nothing', (await call('POST', `/common/officer/${spreadId}/request`, 'test-officer:officer-1')).data.request === 'pending');
  await call('POST', `/common/officer/${spreadId}/request`, 'test-officer:officer-2');
  officerSaw = await officerView('test-officer:officer-1');
  check('while it waits, the officer still gets the redacted version only',
    officerSaw?.request === 'pending' && officerSaw?.originalContent === undefined && officerSaw?.author === null, officerSaw);
  const mine = (await call('GET', '/posts/mine', u1.token)).data.find((p: { id: string }) => p.id === spreadId);
  const asked = mine?.officerRequests?.find((q: { branch: string; status: string }) => q.status === 'pending');
  check('the author sees who asked: the branch, not the officer',
    mine?.officerRequests?.length === 2 && asked?.branch === 'Test' && !JSON.stringify(mine).includes('officer-1'), mine?.officerRequests);
  const [ask1, ask2] = await Promise.all(['officer-1', 'officer-2'].map((officerId) =>
    prisma.officerDetailRequest.findUniqueOrThrow({ where: { postId_officerId: { postId: spreadId, officerId } } })));
  check('nobody but the author can answer',
    (await call('POST', `/posts/${spreadId}/officer-requests/${ask1.id}`, reader.token, { allow: true })).status === 404
      && (await call('POST', `/posts/${spreadId}/officer-requests/${ask1.id}`, u1.token, { allow: 'yes' })).status === 400);
  r = await call('POST', `/posts/${spreadId}/officer-requests/${ask1.id}`, u1.token, { allow: true });
  check('the author allows one officer', r.status === 200 && r.data.status === 'granted', r.data);
  officerSaw = await officerView('test-officer:officer-1');
  check('that officer now gets everything',
    officerSaw?.request === 'granted' && officerSaw?.originalContent === 'An official took a bribe from me.' && officerSaw?.author === u1Me.pseudonym
      && officerSaw?.contactNumber === `+${u1Number}`, officerSaw);
  officerSaw = await officerView('test-officer:officer-2');
  check('another officer still does not', officerSaw?.request === 'pending' && officerSaw?.originalContent === undefined && officerSaw?.author === null, officerSaw);
  await call('POST', `/posts/${spreadId}/officer-requests/${ask2.id}`, u1.token, { allow: false });
  officerSaw = await officerView('test-officer:officer-2');
  check('a refusal stands', officerSaw?.request === 'refused' && officerSaw?.originalContent === undefined
    && (await call('POST', `/common/officer/${spreadId}/request`, 'test-officer:officer-2')).data.request === 'refused', officerSaw);
  await call('POST', `/posts/${spreadId}/officer-requests/${ask1.id}`, u1.token, { allow: false });
  check('the author can take a yes back', (await officerView('test-officer:officer-1'))?.originalContent === undefined);
  // An older account gets its number kept when it signs in with it.
  const u1Row = await prisma.user.findUniqueOrThrow({ where: { id: u1.userId } });
  await prisma.user.update({ where: { id: u1.userId }, data: { phoneSealed: null } });
  r = await call('POST', '/auth/login', undefined, { identifier: u1Number, password: PASSWORD });
  check('an account without the number keeps it once it signs in with it',
    r.status === 200 && openContact((await prisma.user.findUniqueOrThrow({ where: { id: u1.userId } })).phoneSealed) === u1Number, r.data);
  await prisma.user.update({ where: { id: u1.userId }, data: { phoneSealed: u1Row.phoneSealed } });
  // The second choice when posting.
  r = await call('POST', '/posts', u1.token, { content: 'An official at the office took money from me.', category: 'official' });
  check('"Police or government official" needs the second choice', r.status === 400 && /Police or law enforcement/.test(r.data.error), r.data);
  r = await call('POST', '/posts', u1.token, { content: 'A street seller kept shouting at me every day.', category: 'street', subcategory: 'police' });
  check('other types refuse one', r.status === 400, r.data);

  // ── a member's own weightage ──
  check('time on the site is added to the day',
    (await call('POST', '/auth/heartbeat', reader.token, { seconds: 60 })).status === 200
      && (await call('POST', '/auth/heartbeat', reader.token, { seconds: 100000 })).status === 200
      && (await prisma.userActiveDay.findFirstOrThrow({ where: { userId: reader.userId } })).seconds === 180);
  r = await call('GET', '/auth/weight', reader.token);
  // The reader's group is random, so they may be the member who wrote the older post.
  const readerPosts = await prisma.post.count({ where: { ocUserId: reader.userId } });
  check('the reader sees their own weightage: activity, posting, voting',
    r.status === 200 && r.data.activeDays === 1 && r.data.minutes === 3 && r.data.posts === readerPosts
      && r.data.postScore === (readerPosts > 0 ? 1 : 0) && r.data.reviewed >= 1 && r.data.voteScore > 0
      && r.data.weight > 0 && r.data.weight < 1, r.data);
  r = await call('GET', '/auth/weight', u1.token);
  check('the author gets credit for posting', r.status === 200 && r.data.posts === 3 && r.data.postScore === 1, r.data);
  const stored = await prisma.user.findUniqueOrThrow({ where: { id: u1.userId } });
  check('and it is kept on their account', stored.weight === r.data.weight && !!stored.weightUpdatedAt);
  check('nobody else is sent another member\'s weightage',
    !JSON.stringify((await call('GET', `/groups/${groups.A}`, u2.token)).data).includes('"weight"'));

  // ── accounts ──
  check('a comment over 500 characters is refused',
    (await call('POST', `/posts/${postId}/comments`, newcomer.token, { content: 'y'.repeat(501) })).status === 400);
  await sleep(1100);
  r = await call('POST', '/auth/password', u2.token, { currentPassword: PASSWORD, newPassword: 'new-password-2' });
  check('a password change gives a new token and ends the old one',
    r.status === 200 && (await call('GET', '/groups', r.data.token)).status === 200 && (await call('GET', '/groups', u2.token)).status === 401);
  const tries: number[] = [];
  for (let i = 0; i < 4; i++) tries.push((await call('POST', '/auth/login', undefined, { identifier: 'user_3', password: `wrong-${i}` })).status);
  check('wrong passwords are cut off', tries.join() === '401,401,401,429', tries);
  r = await call('GET', '/posts/a%00b', u1.token);
  check('a database error is answered as JSON, without details', r.status === 500 && r.json && !/prisma/i.test(JSON.stringify(r.data)), r.data);

  await adminChecks({ u1, reader, newcomer, spreadId, cycleId, postId, groups });
  await moderationChecks();
}

async function adminChecks(t: {
  u1: TestUser; reader: TestUser; newcomer: TestUser; spreadId: string; cycleId: string; postId: string;
  groups: Record<string, string>;
}): Promise<void> {
  const { u1, newcomer, spreadId, cycleId, groups } = t;
  const ADMIN = 'test-admin:alice';
  const onCommon = async () => ((await call('GET', '/common', newcomer.token)).data.posts ?? []).map((p: { id: string }) => p.id);

  // ── who may use the admin page ──
  check('the admin page refuses the signed-out, members and officers',
    (await call('GET', '/admin/me')).status === 401 && (await call('GET', '/admin/me', u1.token)).status === 401
      && (await call('GET', '/admin/me', 'test-officer:officer-1')).status === 401);
  let r = await call('GET', '/admin/me', ADMIN);
  check('a ProMic admin is let in', r.status === 200 && r.data.email === 'alice@example.com', r.data);
  // Only from a tab opened in iYugam Admin: no pass, or one that is not right, is refused.
  const badPasses = [null, 'not-a-pass', adminPassFor({ aud: 'promic' }), adminPassFor({ expiresIn: -10 }), adminPassFor({ key: 'other' })];
  const refusals = await Promise.all(badPasses.map((p) => callWithPass('GET', '/admin/me', ADMIN, undefined, p)));
  check('the admin page needs an iYugam Admin pass',
    refusals.every((x) => x.status === 403 && x.data.error === 'admin_pass_required'), refusals.map((x) => x.status));

  r = await call('GET', '/admin/overview', ADMIN);
  check('the dashboard counts accounts, groups and posts',
    r.status === 200 && r.data.users.total === (await prisma.user.count()) && r.data.posts.total === (await prisma.post.count())
      && r.data.groups.total === (await prisma.group.count()) && r.data.days.length === 14, r.data);

  // ── accounts ──
  r = await call('GET', `/admin/users?q=${u1.username}`, ADMIN);
  check('an account is found by its username', r.status === 200 && r.data.users.some((u: { id: string }) => u.id === u1.userId), r.data);
  const known = newContact();
  const person: TestUser = (await registerWith('find_me', known.email, known.phone)).data;
  r = await call('GET', `/admin/users?q=${encodeURIComponent(known.email)}`, ADMIN);
  check('and by its email address', r.status === 200 && r.data.users.length === 1 && r.data.users[0].id === person.userId, r.data);
  r = await call('GET', `/admin/users?q=${known.phone}`, ADMIN);
  check('and by its mobile number', r.status === 200 && r.data.users.length === 1 && r.data.users[0].id === person.userId, r.data);
  r = await call('GET', `/admin/users/${u1.userId}`, ADMIN);
  check('an admin sees the account and the posts it wrote',
    r.status === 200 && r.data.username === u1.username && r.data.posts.length === 3 && typeof r.data.posts[0].snippet === 'string'
      && !JSON.stringify(r.data).includes('passwordHash') && !JSON.stringify(r.data).includes('emailHash'), r.data);

  await sleep(1100);
  check('suspending signs the account out and refuses it',
    (await call('POST', `/admin/users/${person.userId}/suspend`, ADMIN, { reason: 'test' })).status === 200
      && (await call('GET', '/groups', person.token)).status === 401);
  r = await call('POST', '/auth/login', undefined, { identifier: person.username, password: PASSWORD });
  check('a suspended account cannot sign in', r.status === 403 && r.data.code === 'SUSPENDED', r.data);
  await call('POST', `/admin/users/${person.userId}/restore`, ADMIN);
  await sleep(1100);
  r = await call('POST', '/auth/login', undefined, { identifier: person.username, password: PASSWORD });
  check('once restored it can', r.status === 200 && (await call('GET', '/groups', r.data.token)).status === 200, r.data);
  const personToken: string = r.data.token;
  await sleep(1100);
  check('signing an account out everywhere ends its tokens',
    (await call('POST', `/admin/users/${person.userId}/signout`, ADMIN)).status === 200
      && (await call('GET', '/groups', personToken)).status === 401);

  // ── posts ──
  r = await call('GET', `/admin/posts/${spreadId}`, ADMIN);
  check('an admin sees the original and who wrote it',
    r.status === 200 && typeof r.data.originalContent === 'string' && r.data.author.username === u1.username && r.data.onCommonPage === true, r.data);
  const holder = await prisma.groupMember.findFirstOrThrow({
    where: { group: { placements: { some: { postId: spreadId } } }, userId: { not: u1.userId } },
    select: { userId: true, user: { select: { username: true } } },
  });
  // Signed directly: some test accounts have used up their sign-in attempts or changed password.
  const holderToken = jwt.sign({ userId: holder.userId, username: holder.user.username }, env.JWT_SECRET);
  check('a member of a group holding the post can read it', (await call('GET', `/posts/${spreadId}`, holderToken)).status === 200);
  await call('POST', `/admin/posts/${spreadId}/hide`, ADMIN, { reason: 'test' });
  check('a hidden post is taken off the common page', !(await onCommon()).includes(spreadId));
  check('and out of its groups', (await call('GET', `/posts/${spreadId}`, holderToken)).status === 403
    && !JSON.stringify((await call('GET', '/groups', holderToken)).data).includes(spreadId));
  r = await call('GET', `/posts/${spreadId}`, u1.token);
  check('its author still sees it, marked hidden', r.status === 200 && r.data.hidden === true, r.data);
  check('and cannot push it', (await call('POST', `/push/${spreadId}/manual`, u1.token)).status === 403);
  await call('POST', `/admin/posts/${spreadId}/unhide`, ADMIN);
  check('unhidden, it is back', (await onCommon()).includes(spreadId) && (await call('GET', `/posts/${spreadId}`, holderToken)).status === 200);

  await call('POST', `/admin/posts/${cycleId}/unlist`, ADMIN);
  check('an unlisted post leaves the common page only',
    !(await onCommon()).includes(cycleId)
      && (await call('GET', '/admin/posts?filter=unlisted', ADMIN)).data.posts.some((p: { id: string }) => p.id === cycleId));
  await call('POST', `/admin/posts/${cycleId}/relist`, ADMIN);
  check('relisted, it is back', (await onCommon()).includes(cycleId));

  const comment = await prisma.comment.create({ data: { postId: spreadId, userId: holder.userId, content: 'A comment to remove.' } });
  check('an admin deletes a comment',
    (await call('DELETE', `/admin/comments/${comment.id}`, ADMIN)).status === 200 && (await prisma.comment.count({ where: { id: comment.id } })) === 0);
  const chat = await prisma.chatMessage.create({ data: { groupId: groups.A, userId: u1.userId, content: 'A message to remove.' } });
  r = await call('GET', `/admin/chat?groupId=${groups.A}`, ADMIN);
  check('and reads and deletes group chat',
    r.data.messages.some((m: { id: string }) => m.id === chat.id)
      && (await call('DELETE', `/admin/chat/${chat.id}`, ADMIN)).status === 200 && (await prisma.chatMessage.count({ where: { id: chat.id } })) === 0);

  // ── settings ──
  check('a setting outside its limits is refused', (await call('PUT', '/admin/settings/pushThreshold', ADMIN, { value: 2 })).status === 400
    && (await call('PUT', '/admin/settings/groupMinMembers', ADMIN, { value: 3 })).status === 400
    && (await call('PUT', '/admin/settings/nothing', ADMIN, { value: 1 })).status === 404);
  check('registration can be paused', (await call('PUT', '/admin/settings/registrationOpen', ADMIN, { value: 0 })).status === 200
    && (await call('GET', '/rules')).data.registrationOpen === false);
  const extra = newContact();
  r = await registerWith('too_late', extra.email, extra.phone);
  check('and then no one can register', r.status === 403, r.data);
  await call('PUT', '/admin/settings/registrationOpen', ADMIN, { value: 1 });
  r = await call('GET', '/admin/settings', ADMIN);
  check('settings list their values and who changed them',
    r.status === 200 && r.data.find((s: { key: string }) => s.key === 'registrationOpen')?.updatedBy === 'alice@example.com', r.data);

  // ── groups ──
  check('a group can be renamed', (await call('PATCH', `/admin/groups/${groups.A}`, ADMIN, { name: 'Renamed' })).status === 200
    && (await prisma.group.findUniqueOrThrow({ where: { id: groups.A } })).name === 'Renamed');
  r = await call('POST', `/admin/groups/${groups.A}/move`, ADMIN, { userId: u1.userId, toGroupId: groups.B });
  check('a member is not moved into a full group', r.status === 409, r.data);
  await call('PUT', '/admin/settings/groupMaxMembers', ADMIN, { value: 10 });
  r = await call('POST', `/admin/groups/${groups.A}/move`, ADMIN, { userId: u1.userId, toGroupId: groups.B });
  check('with room, the member is moved',
    r.status === 200 && (await prisma.groupMember.count({ where: { userId: u1.userId, groupId: groups.B } })) === 1
      && (await prisma.groupMember.count({ where: { userId: u1.userId, groupId: groups.A } })) === 0, r.data);
  r = await call('GET', `/admin/groups/${groups.B}`, ADMIN);
  check('a group shows its members and posts', r.status === 200 && r.data.members.some((m: { user: { id: string } }) => m.user.id === u1.userId), r.data);

  // ── deleting an account ──
  const doomed = await register('doomed_user');
  await prisma.post.create({ data: { originalContent: 'To be deleted.', redactedContent: 'To be deleted.', ocUserId: doomed.userId } });
  check('deleting an account removes it and its posts',
    (await call('DELETE', `/admin/users/${doomed.userId}`, ADMIN)).status === 200
      && (await prisma.user.count({ where: { id: doomed.userId } })) === 0 && (await prisma.post.count({ where: { ocUserId: doomed.userId } })) === 0);

  r = await call('GET', '/admin/log', ADMIN);
  check('every change is in the log, with the admin', r.status === 200 && r.data.total >= 15
    && r.data.actions.every((a: { adminEmail: string }) => a.adminEmail === 'alice@example.com')
    && r.data.actions.some((a: { action: string }) => a.action === 'user.suspend'), r.data.total);
}

/** Terms of use, reports and blocks, in a group of their own. */
async function moderationChecks(): Promise<void> {
  const ADMIN = 'test-admin:alice';
  const [viewer, writer, other] = [await register('mod_viewer'), await register('mod_writer'), await register('mod_other')];
  await prisma.groupMember.deleteMany({ where: { userId: { in: [viewer.userId, writer.userId, other.userId] } } });
  const group = await prisma.group.create({ data: { name: 'Moderation' } });
  for (const u of [viewer, writer]) await prisma.groupMember.create({ data: { groupId: group.id, userId: u.userId } });
  const outsiderGroup = await prisma.group.create({ data: { name: 'Elsewhere' } });
  await prisma.groupMember.create({ data: { groupId: outsiderGroup.id, userId: other.userId } });
  const post = await prisma.post.create({
    data: {
      originalContent: 'Abusive original.', redactedContent: 'Abusive redacted.', ocUserId: writer.userId,
      placements: { create: { groupId: group.id } },
    },
  });
  // Listed on the common page, so that blocking can be seen there too.
  await prisma.post.update({ where: { id: post.id }, data: { listedAt: new Date(), reachedGroups: 1, eligibleGroups: 1, spreadScore: 1 } });
  const comment = (await call('POST', `/posts/${post.id}/comments`, writer.token, { content: 'A nasty comment.' })).data;
  const chat = (await call('POST', `/groups/${group.id}/chat`, writer.token, { content: 'A nasty message.' })).data;

  // ── terms of use ──
  await prisma.user.update({ where: { id: other.userId }, data: { termsAcceptedAt: null } });
  let r = await call('POST', `/groups/${outsiderGroup.id}/chat`, other.token, { content: 'Hello?' });
  check('an account that has not agreed to the terms cannot chat', r.status === 403 && r.data.code === 'TERMS_REQUIRED', r.data);
  check('nor post', (await call('POST', '/posts', other.token, { content: 'A post that is long enough to be one.' })).data.code === 'TERMS_REQUIRED');
  check('but it can still read', (await call('GET', `/groups/${outsiderGroup.id}/chat`, other.token)).status === 200);
  r = await call('POST', '/auth/login', undefined, { identifier: 'mod_other', password: PASSWORD });
  check('signing in tells it to agree first', r.status === 200 && r.data.needsTerms === true, r.data);
  check('it agrees', (await call('POST', '/auth/terms', other.token)).status === 200
    && (await call('GET', '/auth/me', other.token)).data.termsAccepted === true);
  check('and then it can chat', (await call('POST', `/groups/${outsiderGroup.id}/chat`, other.token, { content: 'Hello.' })).status === 201);

  // ── reports ──
  check('a report needs a known reason',
    (await call('POST', '/reports', viewer.token, { targetType: 'post', targetId: post.id, reason: 'boring' })).status === 400);
  check('nothing outside the reader\'s groups can be reported',
    (await call('POST', '/reports', other.token, { targetType: 'chat', targetId: chat.id, reason: 'spam' })).status === 404
      && (await call('POST', '/reports', other.token, { targetType: 'comment', targetId: comment.id, reason: 'spam' })).status === 404);
  check('one\'s own writing cannot be reported',
    (await call('POST', '/reports', writer.token, { targetType: 'chat', targetId: chat.id, reason: 'spam' })).status === 400);
  r = await call('POST', '/reports', viewer.token, { targetType: 'post', targetId: post.id, reason: 'harassment', detail: 'Names a colleague.' });
  check('a member reports a post in their group', r.status === 201 && r.data.alreadyReported === false, r.data);
  check('reporting it again changes nothing',
    (await call('POST', '/reports', viewer.token, { targetType: 'post', targetId: post.id, reason: 'spam' })).data.alreadyReported === true
      && (await prisma.report.count({ where: { targetId: post.id } })) === 1);
  check('a post on the common page can be reported by anyone',
    (await call('POST', '/reports', other.token, { targetType: 'post', targetId: post.id, reason: 'hate' })).status === 201);
  check('and a comment and a chat message',
    (await call('POST', '/reports', viewer.token, { targetType: 'comment', targetId: comment.id, reason: 'violence' })).status === 201
      && (await call('POST', '/reports', viewer.token, { targetType: 'chat', targetId: chat.id, reason: 'sexual' })).status === 201);
  const stored = await prisma.report.findFirstOrThrow({ where: { targetId: post.id, reporterId: viewer.userId } });
  check('the report keeps what the reporter saw, and who wrote it',
    stored.content === 'Abusive redacted.' && stored.authorId === writer.userId && stored.detail === 'Names a colleague.');

  // ── blocks ──
  check('one cannot block oneself', (await call('POST', '/blocks', writer.token, { targetType: 'post', targetId: post.id })).status === 400);
  r = await call('POST', '/blocks', viewer.token, { targetType: 'comment', targetId: comment.id });
  const writerPseudonym = (await prisma.user.findUniqueOrThrow({ where: { id: writer.userId } })).pseudonym;
  check('a member blocks the writer of a comment, told only the pseudonym',
    r.status === 201 && r.data.author === writerPseudonym && !JSON.stringify(r.data).includes(writer.userId), r.data);
  check('their comments are gone for the blocker',
    (await call('GET', `/posts/${post.id}/comments`, viewer.token)).data.every((c: { id: string }) => c.id !== comment.id));
  check('and their chat', (await call('GET', `/groups/${group.id}/chat`, viewer.token)).data.every((m: { id: string }) => m.id !== chat.id));
  check('and their posts, in the group and on the common page',
    (await call('GET', `/groups/${group.id}`, viewer.token)).data.currentPosts.every((p: { id: string }) => p.id !== post.id)
      && (await call('GET', '/common', viewer.token)).data.posts.every((p: { id: string }) => p.id !== post.id));
  check('others still see them',
    (await call('GET', '/common', other.token)).data.posts.some((p: { id: string }) => p.id === post.id)
      && (await call('GET', `/posts/${post.id}/comments`, writer.token)).data.some((c: { id: string }) => c.id === comment.id));
  r = await call('GET', '/blocks', viewer.token);
  check('the block list shows pseudonyms only',
    r.status === 200 && r.data.length === 1 && r.data[0].author === writerPseudonym && !JSON.stringify(r.data).includes(writer.userId), r.data);
  check('nobody else can remove the block', (await call('DELETE', `/blocks/${r.data[0].id}`, other.token)).status === 404);
  check('unblocking brings them back',
    (await call('DELETE', `/blocks/${r.data[0].id}`, viewer.token)).status === 200
      && (await call('GET', `/groups/${group.id}/chat`, viewer.token)).data.some((m: { id: string }) => m.id === chat.id));
  check('reporting with block also blocks',
    (await call('POST', '/reports', viewer.token, { targetType: 'chat', targetId: chat.id, reason: 'sexual', block: true })).data.blocked === true
      && (await call('GET', '/blocks', viewer.token)).data.length === 1);

  // ── the admin's Reports tab ──
  r = await call('GET', '/admin/reports', ADMIN);
  const postItem = r.data.items?.find((i: { targetId: string }) => i.targetId === post.id);
  check('the admin sees one entry per item, with each report and the author',
    r.status === 200 && r.data.items.length === 3 && postItem?.reports.length === 2 && postItem?.author.id === writer.userId
      && postItem?.exists === true && r.data.items[0].targetId === post.id, r.data);
  check('members cannot see reports', (await call('GET', '/admin/reports', viewer.token)).status === 401);
  check('dismissing closes the reports about an item',
    (await call('POST', '/admin/reports/resolve', ADMIN, { targetType: 'comment', targetId: comment.id, action: 'dismiss' })).status === 200
      && (await prisma.comment.count({ where: { id: comment.id } })) === 1
      && (await prisma.report.findFirstOrThrow({ where: { targetId: comment.id } })).resolution === 'dismissed');
  check('removing a reported post hides it',
    (await call('POST', '/admin/reports/resolve', ADMIN, { targetType: 'post', targetId: post.id, action: 'remove' })).status === 200
      && (await prisma.post.findUniqueOrThrow({ where: { id: post.id } })).hiddenAt !== null
      && (await prisma.report.count({ where: { targetId: post.id, resolvedAt: null } })) === 0);
  check('deleting a reported message from Groups & chat closes its reports too',
    (await call('DELETE', `/admin/chat/${chat.id}`, ADMIN)).status === 200
      && (await prisma.report.findFirstOrThrow({ where: { targetId: chat.id } })).resolution === 'removed');
  r = await call('GET', '/admin/reports', ADMIN);
  check('nothing is left open', r.data.items.length === 0 && (await call('GET', '/admin/overview', ADMIN)).data.reports.open === 0, r.data);
  r = await call('GET', '/admin/reports?status=resolved', ADMIN);
  check('closed reports are listed with what was done', r.data.items.length === 3
    && r.data.items.find((i: { targetId: string }) => i.targetId === chat.id)?.exists === false, r.data);
  check('it is all in the log', (await prisma.adminAction.count({ where: { action: { in: ['report.dismiss', 'report.remove'] } } })) === 2);
}

async function main(): Promise<void> {
  const migrate = spawnSync(process.execPath, [path.join(ROOT, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy'], {
    cwd: ROOT, env, encoding: 'utf8',
  });
  if (migrate.status !== 0) {
    console.error(migrate.stdout, migrate.stderr);
    throw new Error('The migrations could not be applied to the test schema');
  }
  console.log(`Migrations applied to schema ${schema}.`);

  const redactor = fakeRedactor();
  const server = spawn(process.execPath, ['--require', 'ts-node/register/transpile-only', 'src/index.ts'], {
    cwd: ROOT, env, stdio: ['ignore', 'pipe', 'inherit'],
  });
  server.stdout.setEncoding('utf8');
  server.stdout.on('data', (chunk: string) => {
    for (const [, id, code] of chunk.matchAll(/\[local code\] \w+ (\S+) (\d{6})/g)) codes.set(id, code);
  });
  try {
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
      await sleep(1000);
      up = await fetch(`${API}/health`).then((res) => res.ok).catch(() => false);
    }
    if (!up) throw new Error('The server did not start');
    await run();
  } finally {
    server.kill();
    redactor.close();
    await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await prisma.$disconnect();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
