import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: { absolute: 'Privacy Policy · ExiThreat' }, description: 'How ExiThreat collects, uses, protects and deletes your information on the website and the Android app.', alternates: { canonical: '/privacy' } };

const CONTACT = 'senkumram777@gmail.com';
const UPDATED = '10 December 2026';

// The ExiThreat website and Android app share this policy (Play Store listing → Privacy policy).
// Keep it in step with what the backend stores: backend/prisma/schema.prisma.
export default function PrivacyPage() {
  return (
    <article className="flex flex-col gap-6 font-mono text-sm text-gray-300 leading-relaxed">
      <header>
        <h1 className="text-xl font-bold text-accent-teal">Privacy Policy</h1>
        <p className="text-xs text-gray-500 mt-1">Last updated {UPDATED}</p>
      </header>

      <p>
        ExiThreat is a place to disclose abuse and threats of any kind without being named: at work, on the
        street, in a neighbourhood, by a police or government official, at home or online. This policy
        explains what the ExiThreat website (exithreat.iyugam.com) and the ExiThreat Android app collect, why,
        who can see it, and how to delete it. ExiThreat is for adults: you must be 18 or older to use it.
      </p>

      <Section title="What we collect">
        <ul className="list-disc pl-5 flex flex-col gap-2">
          <li>
            <b>Your account:</b> a username you choose and a password. The password is stored only as a one-way
            hash; nobody, including us, can read it.
          </li>
          <li>
            <b>Your email address and Indian mobile number:</b> each is confirmed with a 6-digit code and
            stored as a one-way fingerprint, which keeps each email and mobile to one account and lets you sign
            in or reset your password with them. The email address itself is never stored. Your mobile number
            is also stored encrypted, only so that police officers can be given it (see below); if your account
            was made before we did this, it is stored the next time you sign in or reset your password with
            your mobile number.
          </li>
          <li>
            <b>A random pseudonym</b> given to you at sign-up, shown with your posts, comments and chat instead
            of your username.
          </li>
          <li>
            <b>What you write:</b> your disclosures (as you wrote them and an automatically redacted copy),
            comments, group chat messages and your votes.
          </li>
          <li>
            <b>Reports and blocks:</b> when you report a post, comment or chat message, we keep the reason you
            chose, any detail you add and a copy of what you reported; when you block a member, we keep who you
            blocked.
          </li>
          <li>
            <b>How you use ExiThreat:</b> the days you use it, the time spent on it, and which disclosures you
            have read, used to work out your own and your group&apos;s weightage. Days of use are kept for 60
            days.
          </li>
          <li>
            <b>Activity log:</b> for each day you use ExiThreat, how long it was open and in view, how many times
            you opened it, and whether you used the website or the Android app, with the app&apos;s version and
            your phone&apos;s model; and when you sign in, sign up or reset your password. Only the admin sees
            it, to check that ExiThreat works and how it is used (for example during app testing). It is kept
            for 60 days, then deleted automatically, and is deleted at once if you delete your account.
          </li>
          <li>
            <b>ProMic backups</b>, only if you link a ProMic account: the server then fetches your own ProMic
            backup recordings when you open them, to play them to you. They are not stored by ExiThreat.
          </li>
          <li>
            <b>Technical data:</b> your device&apos;s network address is used briefly to limit repeated
            requests, and the servers keep short-lived logs of errors.
          </li>
        </ul>
        <p className="mt-2">
          We do not collect your location, contacts, photos or files. There are no ads and no third-party
          analytics or tracking. The Android app asks for no permission other than internet access.
        </p>
      </Section>

      <Section title="Who can see what">
        <ul className="list-disc pl-5 flex flex-col gap-2">
          <li>Other members see your pseudonym, never your username, email or mobile number.</li>
          <li>
            A disclosure goes to randomly chosen groups you are not in. Their members may read the original
            once, as an image, then see the redacted copy. Disclosures that spread widely reach the common page,
            where members see the redacted copy.
          </li>
          <li>
            Police officers registered through ProMic&apos;s law-enforcement programme can read the original
            and the redacted copy of disclosures on the common page, with the author&apos;s pseudonym and mobile
            number. A disclosure about the police (one filed as about the police, or whose words mention the
            police) is the exception: officers see only its redacted copy, without the pseudonym or mobile
            number, unless its author allows an officer who asks. The author sees the officer&apos;s branch and
            can refuse, or take back a yes.
          </li>
          <li>
            The administrator can read posts, comments and group chat, reads the reports members send, and can
            suspend or delete accounts and content that break the{' '}
            <Link href="/terms" className="text-accent-teal">Terms of Use</Link>.
          </li>
          <li>
            Nobody is told that you reported or blocked them. Your list of blocked members is seen only by you.
          </li>
        </ul>
      </Section>

      <Section title="Services we use">
        <ul className="list-disc pl-5 flex flex-col gap-2">
          <li>Fly.io hosts the website, the server and the database (in Singapore).</li>
          <li>
            Google Firebase confirms mobile numbers by SMS. The temporary Firebase sign-in this creates is deleted
            straight after the number is confirmed.
          </li>
          <li>Gmail sends email confirmation codes.</li>
          <li>
            Google AdSense shows ads on the website&apos;s home, privacy and terms pages only: never next to
            disclosures, in groups or chat, on account or sign-in pages, and not in the Android app. Google
            chooses the ads and, with its partners, uses cookies to show them, which can include ads based on your
            visits to other websites. We give Google nothing about you; see{' '}
            <a href="https://policies.google.com/technologies/partner-sites" className="text-accent-teal">how Google
            uses data from partner sites</a>. You can turn off personalised ads in{' '}
            <a href="https://adssettings.google.com" className="text-accent-teal">Google&apos;s Ad Settings</a>.
          </li>
        </ul>
        <p className="mt-2">We do not sell or share your data with anyone else.</p>
      </Section>

      <Section title="Security">
        <p>
          Everything travels over encrypted connections (HTTPS). Passwords, email addresses and mobile numbers
          are stored only as one-way hashes. You can sign out of every device from your Account page.
        </p>
      </Section>

      <Section title="Keeping and deleting your data">
        <p>
          Your account and what you wrote are kept until you delete your account. You can delete it at any time
          from the Account page in the app or on the website; this permanently removes your account, your
          disclosures, comments, chat messages, votes, reports, blocks and usage records straight away. See{' '}
          <Link href="/delete-account" className="text-accent-teal">how to delete your account</Link>.
        </p>
      </Section>

      <Section title="Changes and contact">
        <p>
          If this policy changes, the new version will be posted here with a new date. Questions or requests:{' '}
          <a href={`mailto:${CONTACT}`} className="text-accent-teal">{CONTACT}</a>.
        </p>
      </Section>
    </article>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm text-gray-400 uppercase tracking-widest">{title}</h2>
      {children}
    </section>
  );
}
