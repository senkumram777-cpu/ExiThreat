// The iYugam Admin pass (backend services/adminPass.ts): the admin page works only in a tab opened
// from iyugam.com/admin.html → Products, which arrives with the pass in the address's fragment
// (#iyadmin=...). It is kept for this tab only (sessionStorage), taken out of the address at once,
// sent with every request as x-iyugam-admin-pass, and handed once to ProMic's claimAdminPass (the
// officer accounts go through ProMic's admin functions, which need the mark it sets).

const KEY = "iyugam-admin-pass";
let inMemory: string | null = null;

function expiryOf(pass: string): number {
  try {
    const p = JSON.parse(atob(pass.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")));
    return typeof p.exp === "number" ? p.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

export function adminPass(): string | null {
  if (typeof window === "undefined") return null;
  const fresh = /(?:^#|&)iyadmin=([A-Za-z0-9._-]+)/.exec(window.location.hash);
  if (fresh) {
    inMemory = fresh[1]!;
    try {
      sessionStorage.setItem(KEY, inMemory);
    } catch {
      // private mode: kept in memory for this page instead
    }
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  }
  let pass = inMemory;
  try {
    pass = sessionStorage.getItem(KEY) ?? inMemory;
  } catch {
    // as above
  }
  if (!pass) return null;
  if (expiryOf(pass) <= Date.now()) {
    inMemory = null;
    try {
      sessionStorage.removeItem(KEY);
    } catch {
      // as above
    }
    return null;
  }
  return pass;
}

export function adminPassHeader(): Record<string, string> {
  const pass = adminPass();
  return pass ? { "x-iyugam-admin-pass": pass } : {};
}

// When this tab's pass runs out (ms since epoch), or null without one.
export function adminPassExpiry(): number | null {
  const pass = adminPass();
  return pass ? expiryOf(pass) : null;
}

// Take the pass out of the address as soon as the app starts, before anything else reads the URL.
if (typeof window !== "undefined") adminPass();

export const NEED_PASS =
  'This admin page works only when opened from iYugam Admin: go to iyugam.com/admin.html → Products → Open ExiThreat Admin. A tab opened from there works for 4 hours.';
