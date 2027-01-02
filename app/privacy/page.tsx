import type { Metadata } from 'next';

import { LegalPage } from '@/components/legal-page';

export const metadata: Metadata = {
  title: 'Privacy',
  description: 'What a HarithKavish Account stores, and what it does not.',
  // Unlike the rest of this service, these two pages are meant to be found.
  robots: { index: true, follow: true },
};

/**
 * Written from the schema rather than from a template.
 *
 * Every claim below is checkable against `lib/db/schema.ts` and the modules that
 * write to it. A privacy policy that describes something other than what the
 * code does is worse than none: it is a statement of intent that nobody can
 * verify and that drifts silently.
 */
export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy" updated="1 January 2027">
      <p>
        A HarithKavish Account is the identity used across harithkavish.com and its services. This
        page describes what that account stores. It covers the account itself — not what any
        individual service does once it knows who you are.
      </p>

      <h2>What is stored</h2>
      <p>Your account holds only what it needs to be your account:</p>
      <ul>
        <li>
          <strong>Your name</strong>, as you entered it, and <strong>your user ID</strong> if you
          chose one. An account created through a provider has no user ID unless you pick one.
        </li>
        <li>
          <strong>Your email address</strong>, and whether anyone has confirmed it. It is asked for
          when you request an invite and asserted by a provider when you connect one. See{' '}
          <em>How your address is used</em> below — an address nobody has confirmed is never used
          to find your account.
        </li>
        <li>
          <strong>A password hash</strong>, if you set a password — Argon2id, never the password
          itself. An account that signs in only through a provider stores no password at all.
        </li>
        <li>
          <strong>Recovery codes</strong>, stored hashed. Each works once.
        </li>
        <li>
          <strong>Passkeys</strong>, if you add any — see below.
        </li>
        <li>
          <strong>Sessions</strong>: a SHA-256 hash of the session token, when it was created, last
          seen and expires, and the browser&rsquo;s user-agent string truncated to 200 characters so
          you can recognise your own sessions. The token itself is never stored.
        </li>
        <li>
          <strong>An account history</strong> — that an account was created, a profile updated, a
          password changed, a provider connected. Timestamps and event types, with no copy of what
          changed.
        </li>
        <li>
          <strong>The approved addresses</strong>: the email addresses the owner lets create an
          account. Yours can be on it before you join, and stays until the owner removes it or you
          delete your account.
        </li>
        <li>
          <strong>Your request for an invite</strong>, if you send one: your email address, your
          message, and which site you came from. The owner reads it. It is deleted once a no has been
          emailed to you, or once you have made your account. Otherwise it is deleted a week after
          the owner answered, the next time they open the list.
        </li>
      </ul>

      <h2>If you connect a provider</h2>
      <p>
        Two kinds of provider can be connected, and they do different things.{' '}
        <strong>Google</strong> proves who you are — it can sign you in.{' '}
        <strong>Gravatar</strong> cannot sign you in at all; it only lends this account your
        picture and the profile you have written there.
      </p>
      <p>
        Connecting a provider such as Google adds another way to reach your account. It does not
        hand your account to them, and your HarithKavish account remains the identity.
      </p>
      <p>From a connected provider we store:</p>
      <ul>
        <li>
          <strong>The provider&rsquo;s subject identifier</strong> — an opaque string identifying you
          to that provider. This is what the connection is keyed on.
        </li>
        <li>
          <strong>The email address it asserted</strong>, if it was verified, and{' '}
          <strong>the picture URL it asserted</strong>. Both are for display and for recognising
          which of your provider accounts is connected.
        </li>
      </ul>
      <p>
        The email address is deliberately <em>not</em> used to find accounts. Matching accounts by
        email address is how a verified address becomes a way to take one over, so it is stored and
        shown, and never looked up.
      </p>
      <p>
        We request only the provider&rsquo;s identity scopes — with Google, that is{' '}
        <span className="mono">openid email profile</span>. No other scope is asked for, because no
        other data is wanted. <strong>Access and refresh tokens are never stored</strong>: the
        provider&rsquo;s answer is verified once, at sign-in, and discarded. Nothing here can act on
        your behalf at a provider, then or later.
      </p>
      <p>
        A provider&rsquo;s picture is shown only if you choose it. The default is a placeholder, and
        you can return to it at any time. Sites and apps you sign in to receive an address on this
        service that leads to the picture you have chosen, so changing it here changes it there. The
        address contains your account&rsquo;s identifier, and anyone who has it can see that picture.
      </p>

      <h3>Gravatar in particular</h3>
      <p>
        If you connect a Gravatar, <strong>the whole profile it returns is stored</strong> and shown
        back to you on your profile page. That is everything you have chosen to put on your Gravatar
        — which may include your name, description, location, job title, company, pronouns, links,
        interests, verified accounts, and, if you have added them there,{' '}
        <strong>contact details and payment information</strong>.
      </p>
      <p>
        None of it is asked for field by field: it is the profile as Gravatar hands it over. If you
        would rather this service did not hold some part of it, remove it from your Gravatar profile
        and reconnect, or disconnect and it goes with the connection.
      </p>
      <p>
        It is a <strong>snapshot, not a live view</strong>. The token that could refresh it is
        discarded as soon as the profile is read — Gravatar&rsquo;s server-side tokens never expire,
        and keeping one would mean holding a credential with no end date. So what you see is what
        was true when you connected, until you reconnect.
      </p>

      <h2>What is not stored</h2>
      <ul>
        <li>Your password, in any recoverable form.</li>
        <li>
          Any biometric data, or any passkey private key. Neither is ever sent to this service.
        </li>
        <li>
          Provider access tokens, refresh tokens or ID tokens — including Gravatar&rsquo;s, which
          would otherwise never expire.
        </li>
        <li>Advertising or analytics identifiers. There are no third-party trackers on this site.</li>
        <li>
          The emails sent to your address. The only ones are the answer to your request for an invite,
          a new link if you ask for one, and notes that your account was created or
          deleted.
        </li>
      </ul>

      <h2>How your address is used</h2>
      <p>
        Your address is how this service recognises that the person signing in with a connected
        provider is someone it already knows — rather than creating a second account beside the one
        you already have.
      </p>
      <p>
        <strong>Only a confirmed address is ever used for that.</strong> An address you typed is not
        confirmed: typing one proves only that it was typed. It becomes confirmed when you create your
        account from the link emailed to it, or when a provider asserts the same address for an
        account you are already signed in to, which is what connecting a provider does. You can sign
        in with a confirmed address and your password.
      </p>
      <p>
        The distinction is the whole point. If an unconfirmed address could be matched, anyone could
        type someone else&rsquo;s when creating an account, wait, and collect that person&rsquo;s
        next sign-in through a provider. So an unconfirmed address is stored, shown to you, and used
        for nothing else.
      </p>

      <h2>Passkeys</h2>
      <p>
        A passkey lets you sign in with your fingerprint, face, device PIN or a security key. The
        check happens entirely on your device.
      </p>
      <p>
        <strong>No biometric data ever reaches this service.</strong> Not a fingerprint, not a face,
        not a Windows Hello PIN, not anything derived from them. Your device verifies you and then
        signs a one-time challenge; what arrives here is that signature.
      </p>
      <p>For each passkey, this service stores only public information:</p>
      <ul>
        <li>The credential&rsquo;s public key and its identifier.</li>
        <li>
          A signature counter, and whether the passkey is synced across your devices — both
          reported by the authenticator.
        </li>
        <li>
          How the authenticator can be reached — USB, NFC, or built into the device — and the name
          you give the passkey. This service is not told what device you used, so it does not claim
          to know.
        </li>
        <li>When it was added and when it was last used.</li>
      </ul>
      <p>
        The private key never leaves your device and is never shared with this service. Removing a
        passkey here deletes what is stored and stops it signing you in; the credential on your
        device is yours to remove there.
      </p>

      <h2>Cookies</h2>
      <p>Only cookies the service cannot work without:</p>
      <ul>
        <li>
          <span className="mono">__Host-hk_session</span> — your session. Host-only, Secure, and not
          readable by scripts.
        </li>
        <li>
          <span className="mono">__Host-hk_oauth</span> — the ten-minute state of a sign-in in
          progress with a provider.
        </li>
        <li>
          <span className="mono">hk.user</span> — your display name and picture, readable across
          harithkavish.com subdomains so each site can show you as signed in. It carries{' '}
          <strong>no authority</strong>: no service treats it as permission to do anything.
        </li>
      </ul>

      <h2>Your IP address</h2>
      <p>
        Requests for an invite, and attempts to sign in with a password, are limited per ten minutes.
        To count them, the database holds a scrambled form of your IP address, and of the email or
        user ID you typed to sign in, made with a secret key that is not in the database. The address
        itself is <strong>never written there</strong>, the scrambled forms are linked to no account,
        and they are removed by the first attempt anybody makes after your ten minutes are over.
        Our hosting provider keeps its own request logs, as any web host does.
      </p>

      <h2>Who else is involved</h2>
      <ul>
        <li><strong>Vercel</strong> — hosting.</li>
        <li><strong>Supabase</strong> — the database.</li>
        <li>
          <strong>Neon</strong> — the database until 31 December 2026. It still holds the accounts
          made before then.
        </li>
        <li>
          <strong>Cloudflare</strong> — keeps a daily backup of the accounts for 30 days. It is
          encrypted before it is stored, and Cloudflare does not have the key.
        </li>
        <li>
          <strong>Resend</strong> — sends the emails about your invite and your new account. It handles your address and
          the text of those emails, and keeps its own record of them.
        </li>
        <li>
          <strong>Google</strong> — only if you choose to sign in with or connect it.
        </li>
        <li>
          <strong>Gravatar</strong> (and WordPress.com, which issues its tokens) — only if you
          choose to connect it.
        </li>
      </ul>
      <p>Your account is not sold, rented or shared with anyone else.</p>

      <h2>Deleting your account</h2>
      <p>
        Deletion is immediate and permanent. The account row is deleted outright rather than marked
        deleted, and your sessions, provider connections and recovery codes go with it. Your user ID
        is released and someone else may take it.
      </p>
      <p>
        Encrypted backups made before you deleted your account still contain it until they expire,
        at most 30 days later. Sessions are never in a backup.
      </p>
      <p>
        The account history is kept, with its link to you removed — so the record that something
        happened survives, while nothing identifying you does. It carries no copy of your name or
        user ID.
      </p>

      <h2>Contact</h2>
      <p>
        Questions about this account service: <span className="mono">harithkavish40@gmail.com</span>.
      </p>
    </LegalPage>
  );
}
