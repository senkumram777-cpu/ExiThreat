/**
 * API client — typed wrappers around all ExiThreat backend endpoints.
 * Auth token is read from localStorage and attached to every request.
 */

import { clearSession } from './session';

export const BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api';

// ── Types ─────────────────────────────────────────────────────────────────

export interface AuthResponse {
  token: string;
  userId: string;
  username: string;
  /** An older account without its email and mobile number: it must add them first. */
  needsContact?: boolean;
  /** An account made before there were terms of use: it must agree to them before writing anything. */
  needsTerms?: boolean;
}

export type ContactChannel = 'email' | 'phone';

/** The signed-in member's own weightage; every score is 0 to 1. */
export interface MyWeight {
  weight: number;
  activityScore: number;
  postScore: number;
  /** null until a post has reached their group for them to go through. */
  voteScore: number | null;
  activeDays: number;
  minutes: number;
  posts: number;
  reviewed: number;
  due: number;
  /** The days counted: the last 30, or since the account was made. */
  windowDays: number;
}

export interface Me {
  userId: string;
  username: string;
  /** Shown with their posts instead of the username. */
  pseudonym: string;
  hasEmail: boolean;
  hasPhone: boolean;
  /** Whether they have agreed to the terms of use (/terms). */
  termsAccepted: boolean;
}

/** What a member can report or block someone from: a post, a comment or a group chat message. */
export type ReportTarget = 'post' | 'comment' | 'chat';

/** The reasons a report can give (backend routes/moderation.ts, REPORT_REASONS). */
export const REPORT_REASONS: Array<[string, string]> = [
  ['harassment', 'Harassment or bullying'],
  ['hate', 'Hate speech'],
  ['violence', 'Threats or violence'],
  ['sexual', 'Sexual content'],
  ['personal_info', "Shares someone's private information"],
  ['spam', 'Spam or false'],
  ['other', 'Something else'],
];

/** A member the signed-in user has blocked, by pseudonym. `id` is the block's own. */
export interface BlockedMember {
  id: string;
  author: string;
  createdAt: string;
}

export interface Post {
  id: string;
  redactedContent: string;
  /** The type of threat its author chose (lib/categories.ts); null when none. */
  category: string | null;
  /** The second choice under the type (lib/categories.ts SUBCATEGORIES), if it has one. */
  subcategory?: string | null;
  totalWeight: number;
  createdAt: string;
  /** The reader's own group among those the post is in (null for the author). */
  groupId: string | null;
  /** Whether the signed-in user wrote it. */
  isAuthor: boolean;
  /** The author's pseudonym; never their username. */
  author: string;
  isMember: boolean;
  /** Whether the signed-in user can still open the unredacted first look. */
  firstLook: 'available' | 'used';
  /** An admin has hidden it; then only its author can open it. */
  hidden?: boolean;
  lastManualPushAt: string | null;
  _count: { pushVotes: number; comments: number };
  /** Sent to the author only. */
  journey?: PostJourney;
}

/** How far a post has travelled. */
export interface PostJourney {
  /** The number of groups it has left so far. */
  groupsPassed: number;
  /** The number of groups it is in now (up to five). */
  inGroups: number;
  /** When it last reached a group. */
  arrivedAt: string;
}

/** A post on the common page (it has reached 20% of the groups) or the top posts page (40%). */
export interface CommonPost {
  id: string;
  /** Its place in the list, 1 first. */
  rank: number;
  /**
   * The author's pseudonym. For an officer, null on a complaint about the police until its author
   * allows them to see it.
   */
  author: string | null;
  redactedContent: string;
  category: string | null;
  /** The second choice under the type (lib/categories.ts SUBCATEGORIES), if it has one. */
  subcategory?: string | null;
  /** Officers only, and on a complaint about the police only once its author allows it. */
  originalContent?: string;
  /** Officers only, like the original: the author's mobile number, null when none is on record. */
  contactNumber?: string | null;
  /** Officers only: a complaint about the police, whose details the author must allow. */
  protected?: boolean;
  /** Officers only, on a protected post: this officer's request for its details. */
  request?: OfficerRequestStatus | null;
  createdAt: string;
  listedAt: string;
  /** How long it took to reach 20% of the groups. */
  listedAfterMs: number;
  /** When it reached 40% of the groups and went on the top posts page; null if it has not. */
  topListedAt: string | null;
  /** How long it took to reach 40% of the groups; null if it has not. */
  topListedAfterMs: number | null;
  reachedGroups: number;
  eligibleGroups: number;
  /** Share of the groups reached per day since it was posted; the common page is ordered by it. */
  spreadScore: number;
  /** The top posts page is ordered by it, heaviest first. */
  totalWeight: number;
}

export interface CommonPage {
  total: number;
  offset: number;
  posts: CommonPost[];
}

/** A group on the author's map: by name and weight only, under a key valid for one answer. */
export interface GroupMapNode {
  key: string;
  name: string;
  /** 0 to 1. */
  weight: number;
  /** The post is in this group now. */
  current: boolean;
  /** The post has been in this group and left it. */
  passed: boolean;
  /** Covered in the current round: arrived since it began, or reading it now. */
  covered: boolean;
  /** Can be sent the post (enough members, and not the author's own group). */
  eligible: boolean;
  /** One of the author's own groups. */
  own: boolean;
  /** When it arrived, for the groups it is in now; null for the others. */
  arrivedAt: string | null;
}

/** Who sent the post where: `from` is a node key, or "you" for the author. */
export interface GroupMapEdge {
  from: string;
  to: string;
  by: 'start' | 'group' | 'author';
  at: string;
}

/** Sent to the author only: every group, the path their post has taken, and its round. */
export interface GroupMap {
  /** 1 at first; one more each time the post has been to every eligible group. */
  round: number;
  eligibleGroups: number;
  /** Eligible groups covered in this round. */
  coveredGroups: number;
  nodes: GroupMapNode[];
  edges: GroupMapEdge[];
}

export type OfficerRequestStatus = 'pending' | 'granted' | 'refused';

/**
 * An officer asking the author of a complaint about the police for its exact words, pseudonym
 * and mobile number. The author sees the officer's branch only.
 */
export interface OfficerRequest {
  id: string;
  branch: string;
  status: OfficerRequestStatus;
  createdAt: string;
  decidedAt: string | null;
}

/** One of the signed-in user's own posts, as listed under "My Disclosures". */
export interface MyPost {
  id: string;
  redactedContent: string;
  category: string | null;
  /** The second choice under the type (lib/categories.ts SUBCATEGORIES), if it has one. */
  subcategory?: string | null;
  totalWeight: number;
  createdAt: string;
  lastManualPushAt: string | null;
  /** When an admin hid it, if they did. */
  hiddenAt: string | null;
  /** `history` is the number of groups the post has left so far. */
  _count: { pushVotes: number; comments: number; history: number };
  /** The number of groups it is in now, and when it last reached one. */
  inGroups: number;
  arrivedAt: string;
  /** Officers who asked to see what a complaint about the police keeps from them, newest first. */
  officerRequests: OfficerRequest[];
}

export interface Comment {
  id: string;
  postId: string;
  content: string;
  createdAt: string;
  /** The writer's pseudonym; never their username. */
  author: string;
  /** Whether the signed-in user wrote it. */
  mine: boolean;
}

export interface Group {
  id: string;
  name: string;
  /** The group's weight, 0 to 1, from how active its members are. */
  trustScore: number;
  /** Members' days of use, 0 to 1. */
  loginScore: number;
  /** How many posts members went through, 0 to 1; null before there were any. */
  reviewScore: number | null;
  weightUpdatedAt: string | null;
  createdAt: string;
  _count: { members: number; currentPosts: number };
}

/** Only sent to members of the group. */
export interface GroupDetail extends Group {
  isMember: boolean;
  /** The reader's own pseudonym, which their messages and comments show. */
  myPseudonym: string;
  currentPosts: Array<{
    id: string;
    redactedContent: string;
    category: string | null;
    /** The second choice under the type (lib/categories.ts SUBCATEGORIES), if it has one. */
    subcategory?: string | null;
    totalWeight: number;
    createdAt: string;
    /** The author's pseudonym. */
    author: string;
    _count: { pushVotes: number; comments: number };
  }>;
}

export interface PushStatus {
  hasVoted: boolean;
  /** Whether the signed-in user has opened the first look; they cannot vote before that. */
  hasRead: boolean;
  voteCount: number;
  /** What the votes are measured against: recently active members, never fewer than the minimum. */
  totalMembers: number;
  pushPercentage: number;
  thresholdReached: boolean;
  /** In the answer to a vote: that vote moved the post on, out of the voter's group. */
  moved?: boolean;
}

export interface WeightageResult {
  postId: string;
  aggregatedWeight: number;
  groupsTraversed: number;
  history: Array<{
    groupId: string;
    groupName: string;
    pushPercentage: number;
    movedAt: string;
    wasManualPush: boolean;
  }>;
}

export interface ChatMessage {
  id: string;
  groupId: string;
  content: string;
  createdAt: string;
  /** The writer's pseudonym; never their username. */
  author: string;
  /** Whether the signed-in user wrote it. */
  mine: boolean;
}

export interface ProMicLinkStatus {
  linked: boolean;
  hostName?: string | null;
  linkedAt?: string;
}

export interface ProMicAudioBackup {
  id: string;
  startTimestamp: number;
  endTimestamp: number;
  durationMs: number;
  isThreatClip: boolean;
  lat: number | null;
  lon: number | null;
}

export interface ProMicVideoBackup {
  id: string;
  cameraFacing: 'FRONT' | 'BACK';
  startTimestamp: number;
  endTimestamp: number;
  durationMs: number;
  lat: number | null;
  lon: number | null;
}

// ── Helpers ───────────────────────────────────────────────────────────────

function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('exithreat_token');
}

// Earlier versions of the service worker kept copies of API responses, the first-look image
// among them, in this cache. next.config.js no longer fills it; this empties what is left.
if (typeof window !== 'undefined' && 'caches' in window) {
  caches.delete('cross-origin').catch(() => {});
}

/**
 * The first look: a PNG (base64) of the original drawn in rows, which the website lays end to
 * end into one line. `rows` are the rows' widths and `rowHeight` their height, in image pixels;
 * the image is drawn `scale` times the size it is shown.
 */
export interface PaperStrip {
  image: string;
  rows: number[];
  rowHeight: number;
  scale: number;
}

/**
 * Where a request comes from, for the activity log (admin → Testers): the website in a browser
 * tab, or installed to the home screen (pwa). The Android app sends 'android' itself.
 */
function clientName(): string {
  if (typeof window === 'undefined') return 'web';
  const installed = window.matchMedia?.('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return installed ? 'pwa' : 'web';
}

async function req<T>(
  method: string,
  path: string,
  body?: unknown,
  binary = false,
  keepalive = false,
): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(!binary ? { 'Content-Type': 'application/json' } : {}),
    'X-Client': clientName(),
  };

  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    // A report sent as the page is hidden or closed still arrives.
    ...(keepalive ? { keepalive: true } : {}),
  });

  if (binary && res.ok) return res.blob() as unknown as T;

  // Errors are JSON with an `error` message, but a proxy in between may answer in plain text.
  let data: { error?: string; code?: string } | null = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  // The session has run out, the password was changed elsewhere, or the account is gone:
  // forget it and ask the user to sign in again. A wrong password at sign-in is also a 401,
  // and stays on the sign-in page.
  if (res.status === 401 && token && !path.startsWith('/auth/login')) {
    clearSession();
    if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/auth/')) {
      window.location.assign('/auth/login?expired=1');
    }
    throw new Error('You have been signed out. Please sign in again.');
  }

  // An admin has suspended the account: its sign-in is over; signing in again says why.
  if (res.status === 403 && data?.code === 'SUSPENDED' && token) {
    clearSession();
    if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/auth/')) {
      window.location.assign('/auth/login?expired=1');
    }
    throw new Error(data.error ?? 'This account has been suspended.');
  }

  // An account that has not agreed to the terms of use tried to write something.
  if (res.status === 403 && data?.code === 'TERMS_REQUIRED') {
    if (typeof window !== 'undefined' && window.location.pathname !== '/terms') {
      window.location.assign('/terms?agree=1');
    }
    throw new Error(data.error ?? 'Agree to the terms of use to post, comment or chat.');
  }

  // An older account that has not added its email and mobile number yet.
  if (res.status === 403 && data?.code === 'CONTACT_REQUIRED') {
    if (typeof window !== 'undefined' && window.location.pathname !== '/account/contact') {
      window.location.assign('/account/contact');
    }
    throw new Error(data.error ?? 'Add your email address and mobile number to continue.');
  }

  if (!res.ok) throw new Error(data?.error ?? `Request failed (${res.status})`);
  return data as T;
}

// ── Auth ──────────────────────────────────────────────────────────────────

export const auth = {
  /** Sends a 6-digit code to an email address (mobile numbers: lib/firebasePhone.ts). */
  verifyStart: (channel: ContactChannel, value: string) =>
    req<{ verificationId: string; expiresInSeconds: number; resendInSeconds: number }>(
      'POST', '/auth/verify/start', { channel, value }),
  /** A mobile number confirmed by Firebase: its ID token, exchanged for a confirmation id. */
  verifyPhone: (idToken: string) => req<{ verificationId: string }>('POST', '/auth/verify/phone', { idToken }),
  verifyCheck: (verificationId: string, code: string) =>
    req<{ verified: boolean }>('POST', '/auth/verify/check', { verificationId, code }),
  /** Only with the terms of use agreed to. */
  register: (username: string, password: string, emailVerificationId: string, phoneVerificationId: string) =>
    req<AuthResponse>('POST', '/auth/register', { username, password, emailVerificationId, phoneVerificationId, acceptTerms: true }),
  /** Agrees to the terms of use, for an account made before there were any. */
  acceptTerms: () => req<{ ok: boolean }>('POST', '/auth/terms'),
  /** `identifier` is the username, email address or mobile number. */
  login: (identifier: string, password: string) =>
    req<AuthResponse>('POST', '/auth/login', { identifier, password }),
  me: () => req<Me>('GET', '/auth/me'),
  /**
   * Time on the site since the last report, for the member's weightage and the activity log.
   * `leaving`: sent as the page is hidden, so it must survive the page closing.
   */
  heartbeat: (seconds: number, leaving = false) => req<{ ok: boolean }>('POST', '/auth/heartbeat', { seconds }, false, leaving),
  /** The member's own weightage, worked out now. */
  myWeight: () => req<MyWeight>('GET', '/auth/weight'),
  /** For an older account: adds the email and/or mobile number it lacks. */
  addContact: (emailVerificationId: string | null, phoneVerificationId: string | null) =>
    req<AuthResponse>('POST', '/auth/contact', {
      ...(emailVerificationId ? { emailVerificationId } : {}),
      ...(phoneVerificationId ? { phoneVerificationId } : {}),
    }),
  /** A new password, proved with a code to the account's email or mobile. Signs out everywhere else. */
  reset: (channel: ContactChannel, verificationId: string, newPassword: string) =>
    req<AuthResponse>('POST', '/auth/reset', { channel, verificationId, newPassword }),
  /** Returns a new token; tokens on every other device stop working. */
  changePassword: (currentPassword: string, newPassword: string) =>
    req<AuthResponse>('POST', '/auth/password', { currentPassword, newPassword }),
  /** Every token issued so far stops working, including this device's. */
  signOutAll: () => req<{ ok: boolean }>('POST', '/auth/signout-all'),
  /** Deletes the account and everything it wrote, for good. */
  deleteAccount: (password: string) => req<{ ok: boolean }>('POST', '/auth/delete', { password }),
};

// ── Posts ─────────────────────────────────────────────────────────────────

export const posts = {
  /**
   * `category`: the type of threat (lib/categories.ts), or null for none, and `subcategory` the
   * second choice under it where it has one. `aiChecked`: whether the preview the author approved
   * had the AI check; one that had it is not saved without it.
   */
  create: (content: string, category: string | null, subcategory: string | null, aiChecked: boolean) =>
    req<Pick<Post, 'id' | 'redactedContent' | 'category' | 'totalWeight' | 'createdAt' | 'groupId'>>('POST', '/posts', { content, category, subcategory, aiChecked }),
  /** The author answers an officer's request: `allow` shows them the details, otherwise refuses (or takes a yes back). */
  answerOfficer: (postId: string, requestId: string, allow: boolean) =>
    req<OfficerRequest>('POST', `/posts/${postId}/officer-requests/${requestId}`, { allow }),
  /** What the redacted version of this text would be, and whether the AI checked it too. Nothing is saved. */
  preview: (content: string) => req<{ redactedContent: string; aiChecked: boolean }>('POST', '/posts/preview', { content }),
  /** Wakes the AI redactor while the author writes, so the preview does not wait for it. */
  warm: () => req<{ ok: boolean }>('POST', '/posts/warm').catch(() => undefined),
  /** The signed-in user's own posts, newest first. */
  mine: () => req<MyPost[]>('GET', '/posts/mine'),
  get: (id: string) => req<Post>('GET', `/posts/${id}`),
  /** The author's map of the groups (author only). */
  map: (id: string) => req<GroupMap>('GET', `/posts/${id}/map`),
  /** Fetches the unredacted PNG strip as a Blob. Refused once the first look is used up. */
  getStrip: (id: string) => req<PaperStrip>('GET', `/posts/${id}/strip`),
  /** Ends the first look. `keepalive` lets it go out while the page is being left. */
  /** "done": the reader tapped "Done reading" and is shown the redacted version; "left": they left. */
  stripDone: (id: string, reason: 'done' | 'left') => {
    const token = getToken();
    fetch(`${BASE}/posts/${id}/strip/done`, {
      method: 'POST',
      keepalive: true,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    }).catch(() => {});
  },
  getComments: (id: string) => req<Comment[]>('GET', `/posts/${id}/comments`),
  addComment: (id: string, content: string) =>
    req<Comment>('POST', `/posts/${id}/comments`, { content }),
};

// ── Groups ────────────────────────────────────────────────────────────────

export const groups = {
  /** The signed-in user's own groups. The server assigns them; nobody joins or creates one. */
  list: () => req<Group[]>('GET', '/groups'),
  get: (id: string) => req<GroupDetail>('GET', `/groups/${id}`),
  heartbeat: (id: string, secondsSpent: number) =>
    req<{ ok: boolean }>('POST', `/groups/${id}/heartbeat`, { secondsSpent }),
  getChat: (id: string, limit = 50) =>
    req<ChatMessage[]>('GET', `/groups/${id}/chat?limit=${limit}`),
  sendChat: (id: string, content: string) =>
    req<ChatMessage>('POST', `/groups/${id}/chat`, { content }),
};

// ── Push ──────────────────────────────────────────────────────────────────

export const push = {
  vote: (postId: string) => req<PushStatus>('POST', `/push/${postId}/vote`),
  retractVote: (postId: string) => req<{ voted: boolean }>('DELETE', `/push/${postId}/vote`),
  manualPush: (postId: string) =>
    req<{ moved: boolean; groupsAdded: number; message: string }>('POST', `/push/${postId}/manual`),
  status: (postId: string) => req<PushStatus>('GET', `/push/${postId}/status`),
};

// ── Weightage ─────────────────────────────────────────────────────────────

function categoryParam(category: string): string {
  return category ? `&category=${encodeURIComponent(category)}` : '';
}

/** Which list: the common page or the top posts page. */
export type CommonView = 'common' | 'top';

const viewPath = (view: CommonView) => (view === 'top' ? '/top' : '');

export const common = {
  /**
   * The common page (or the top posts page, `view` "top"), 30 posts from `offset`; only one type
   * of threat when `category` is set.
   */
  list: (offset = 0, category = '', view: CommonView = 'common') =>
    req<CommonPage>('GET', `/common${viewPath(view)}?offset=${offset}${categoryParam(category)}`),
  /** The same for an officer, with the original versions; `token` is their ProMic session. */
  officerList: async (token: string, offset = 0, category = '', view: CommonView = 'common'): Promise<CommonPage> => {
    const res = await fetch(`${BASE}/common/officer${viewPath(view)}?offset=${offset}${categoryParam(category)}`, { headers: { Authorization: `Bearer ${token}` } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(res.status === 401 ? 'Sign in again.' : data.error ?? `Request failed (${res.status})`);
    return data as CommonPage;
  },
  /** An officer asks the author of a complaint about the police for its details; returns the request's status. */
  askAuthor: async (token: string, postId: string): Promise<OfficerRequestStatus> => {
    const res = await fetch(`${BASE}/common/officer/${postId}/request`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(res.status === 401 ? 'Sign in again.' : data.error ?? `Request failed (${res.status})`);
    return data.request as OfficerRequestStatus;
  },
};

export const weightage = {
  get: (postId: string) => req<WeightageResult>('GET', `/weightage/${postId}`),
};

// ── Reports and blocks ────────────────────────────────────────────────────

export const moderation = {
  /** Reports a post, comment or chat message to the admin; `block` also blocks its writer. */
  report: (targetType: ReportTarget, targetId: string, reason: string, detail: string, block: boolean) =>
    req<{ ok: boolean; alreadyReported: boolean; blocked: boolean }>(
      'POST', '/reports', { targetType, targetId, reason, detail, block }),
  /** Blocks whoever wrote it: their posts, comments and chat are no longer shown. */
  block: (targetType: ReportTarget, targetId: string) =>
    req<{ ok: boolean; author: string }>('POST', '/blocks', { targetType, targetId }),
  blocked: () => req<BlockedMember[]>('GET', '/blocks'),
  unblock: (id: string) => req<{ ok: boolean }>('DELETE', `/blocks/${id}`),
};

// ── ProMic ────────────────────────────────────────────────────────────────

export const promic = {
  getLink: () => req<ProMicLinkStatus>('GET', '/promic/link'),
  /** Redeems a one-time code from the ProMic app (Settings → Link ExiThreat Account). */
  link: (code: string) => req<ProMicLinkStatus>('POST', '/promic/link', { code }),
  unlink: () => req<ProMicLinkStatus>('DELETE', '/promic/link'),
  listBackups: () =>
    req<{ audio: ProMicAudioBackup[]; video: ProMicVideoBackup[] }>('GET', '/promic/backups'),
  /** Fetches the decrypted backup (WAV or MP4) as a Blob — play it via an object URL. */
  getMedia: (kind: 'audio' | 'video', id: string) =>
    req<Blob>('GET', `/promic/backups/${kind}/${id}`, undefined, true),
};
