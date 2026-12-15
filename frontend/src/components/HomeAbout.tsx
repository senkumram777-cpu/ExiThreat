// The home page's longer explanation, rendered on the server so it is in the HTML itself (for
// search engines and first visits). It describes the app as it works; numbers that admins can
// change (push thresholds, the common page's share of groups) are left out on purpose.
import Link from 'next/link';

const STEPS = [
  'Write a disclosure and choose the type of threat: workplace, street, neighbourhood, police or government official, sexual abuse, physical abuse, domestic, online or other.',
  'Before you send it, ExiThreat shows a redacted copy, with names, phone numbers, vehicle numbers, badge and case numbers, email addresses, addresses and named places replaced, so you can check that nothing identifies you or anyone else.',
  'Your disclosure goes to a randomly chosen group of members that you are not in. Nobody can choose which disclosures they get.',
  'Each member of that group can read your exact words once, shown as an image, and after that only the redacted version.',
  'If enough members vote to push it, it moves on to more groups. Every group that backs it adds to its credibility.',
  'Disclosures backed by enough of the groups are listed on the common page for every member to see, and can be filtered by type of threat. You can follow where your own disclosure has travelled on its group map.',
];

const PROTECTED = [
  'Other members see only a random pseudonym, never your username, email address or mobile number.',
  'Your email address and mobile number are confirmed with a code and then stored only as a one-way fingerprint, never as the address or number itself.',
  'No ads, no third-party tracking, and no location, contacts or photo access: the app asks only for internet access.',
  'You can delete your account, and everything you wrote, at any time.',
];

const SAFE = [
  'Everyone agrees to the Terms of Use before posting: no harassment, threats, hate, sexual content, other people\'s private information, false accusations or spam.',
  'Report any post, comment or chat message to the administrator, or block the member who wrote it. Blocked members\' posts and messages disappear for you, and they are not told.',
  'The administrator reviews reports and removes content and accounts that break the rules.',
];

const FAQ: [string, string][] = [
  ['Is it really anonymous?', 'Members only ever see your pseudonym. Your email address and mobile number are kept only as one-way fingerprints, and the redacted copy lets you remove anything that could identify you before you send.'],
  ['What kinds of abuse can I report?', 'Any threat or abuse, wherever it happened: at work, on the street, in your neighbourhood, at home, online, or by a police or government official, including sexual and physical abuse.'],
  ['Who decides whether my story spreads?', 'Other members do, by voting in randomly chosen groups. There is no algorithm pushing posts and nobody can pick which disclosures they review.'],
  ['Can the police see my disclosure?', 'Disclosures that reach the common page can be read by police officers registered through the ProMic law-enforcement programme.'],
];

const h2 = 'font-mono font-bold text-lg text-accent-teal mb-3';
const li = 'font-mono text-xs text-gray-400 leading-relaxed';

export default function HomeAbout() {
  return (
    <div className="flex flex-col gap-10 mt-12 max-w-2xl mx-auto">
      <section>
        <h2 className={h2}>How ExiThreat works</h2>
        <p className={`${li} mb-3`}>
          Harassment on the way home, a neighbour who threatens your family, an official who demands a bribe, a manager who bullies you, abuse at
          home: many people stay silent because speaking up puts their safety, their home or their job at risk. ExiThreat lets you describe what
          happened under a pseudonym, and lets other members judge it and carry it further.
        </p>
        <ol className="list-decimal pl-5 flex flex-col gap-2">
          {STEPS.map((s) => <li key={s} className={li}>{s}</li>)}
        </ol>
      </section>
      <section>
        <h2 className={h2}>Your identity stays protected</h2>
        <ul className="list-disc pl-5 flex flex-col gap-2">{PROTECTED.map((s) => <li key={s} className={li}>{s}</li>)}</ul>
      </section>
      <section>
        <h2 className={h2}>A safe community</h2>
        <ul className="list-disc pl-5 flex flex-col gap-2">{SAFE.map((s) => <li key={s} className={li}>{s}</li>)}</ul>
      </section>
      <section>
        <h2 className={h2}>Questions</h2>
        <div className="flex flex-col gap-4">
          {FAQ.map(([q, a]) => (
            <div key={q}>
              <h3 className="font-mono font-bold text-sm text-gray-200 mb-1">{q}</h3>
              <p className={li}>{a}</p>
            </div>
          ))}
        </div>
      </section>
      <p className="font-mono text-xs text-gray-500 text-center pb-6">
        <Link href="/auth/register" className="text-accent-red">Create an anonymous account</Link>
        {' · '}<Link href="/privacy">Privacy</Link>{' · '}<Link href="/terms">Terms</Link>{' · '}
        <a href="https://iyugam.com/exithreat.html">About ExiThreat</a>
        <br />ExiThreat is not an emergency service. If you are in immediate danger, call 112.
      </p>
    </div>
  );
}
