import Link from 'next/link';
import { APP_NAME, GOVERNING_STATE, HELPLINE, LEGAL_NAME, PLANS, SUPPORT_EMAIL, TERMS_UPDATED, TRIAL_HOURS } from '@/lib/config';

export const metadata = { title: `Terms & Disclaimer · ${APP_NAME}` };

export default function TermsPage() {
  return (
    <article className="legal stack">
      <h1>Terms of Use &amp; Disclaimer</h1>
      <p className="muted small">Last updated {TERMS_UPDATED}</p>

      <div className="card stack tight">
        <strong>The short version</strong>
        <ul className="plain">
          <li>{APP_NAME} shares sports data and betting ideas. We are not a sportsbook. No bets are placed, held or paid through this app. The only money you pay us is your subscription.</li>
          <li>Nothing here is a guarantee or financial advice. Models and streaks are wrong often, and most multi-leg parlays lose.</li>
          <li>You must be 21 or older, and you are responsible for following the betting laws where you live.</li>
          <li>You alone decide whether and how much to bet, and you alone are responsible for any losses.</li>
          <li>
            If gambling stops being fun, get help: {HELPLINE.nationalText}. In Florida, call or text {HELPLINE.florida}.
          </li>
        </ul>
      </div>

      <section>
        <h2>1. Who we are and what this is</h2>
        <p>
          {APP_NAME} is operated by {LEGAL_NAME} (&quot;we&quot;, &quot;us&quot;). It provides sports statistics, trend analysis, model-generated betting ideas
          (&quot;picks&quot;), a pick builder, an AI assistant and a member community, for information and entertainment only. By creating an account or using{' '}
          {APP_NAME} you agree to these terms.
        </p>
      </section>

      <section>
        <h2>2. We are not a sportsbook</h2>
        <p>
          We do not accept, place, broker, hold or settle wagers, and we never hold your betting funds. Any bet you make is made by you, with a sportsbook you choose,
          under that sportsbook&apos;s rules. We are not affiliated with, endorsed by or paid by any sportsbook unless we clearly say so.
        </p>
      </section>

      <section>
        <h2>3. No advice and no guarantees</h2>
        <p>
          Picks, probabilities, &quot;edges&quot;, streaks, records and AI answers are estimates and opinions, not facts or promises. They are not financial,
          investment, legal or tax advice. Past results, including our public record, do not predict future results. Parlays multiply risk and the
          sportsbook&apos;s margin, and long parlays usually lose. Never bet money you need or cannot afford to lose.
        </p>
      </section>

      <section>
        <h2>4. Data and accuracy</h2>
        <p>
          Lines, odds, statistics, injury reports and scores come from third parties and may be delayed, incomplete or wrong. Lines move constantly. A
          &quot;Model line&quot; is our own estimated price, not an offer from any sportsbook: check the actual line and price at your sportsbook before
          betting. Results are graded automatically and may contain errors. The AI assistant can make mistakes. We may correct, change or remove any
          content at any time.
        </p>
      </section>

      <section>
        <h2>5. Eligibility and the law where you are</h2>
        <p>
          You must be at least 21 years old, or older if the legal age for sports betting where you live is higher. Sports betting is illegal in some
          places. It is your responsibility to know and follow the laws that apply to you. {APP_NAME} is void where prohibited. If you have self-excluded
          from gambling anywhere, please do not use this app and ask us to close your account.
        </p>
      </section>

      <section>
        <h2>6. Responsible gambling</h2>
        <p>
          Set limits before you bet, never chase losses, and take breaks. Free, confidential help is available 24/7 through the National Problem Gambling
          Helpline ({HELPLINE.national}; {HELPLINE.nationalText}) and, in Florida, the 888-ADMIT-IT HelpLine ({HELPLINE.florida}). You can ask us to close
          your account at any time by emailing {SUPPORT_EMAIL}.
        </p>
      </section>

      <section>
        <h2>7. Your risk, and limits on our liability</h2>
        <p>
          You use {APP_NAME} at your own risk and are solely responsible for your betting decisions and their results. To the fullest extent the law allows,
          {APP_NAME} is provided &quot;as is&quot; without warranties of any kind, and {LEGAL_NAME} and its owners, contractors and partners are not liable
          for any betting or financial losses, or for any indirect, incidental, special or consequential damages. Our total liability for any claim is
          limited to the subscription fees you paid us in the 12 months before the claim. You agree to indemnify and hold us harmless from claims arising
          from your use of the app, your bets, your posts, or your breach of these terms.
        </p>
      </section>

      <section>
        <h2>8. Free trial and subscriptions</h2>
        <ul className="plain">
          <li>
            New accounts get one free trial of {TRIAL_HOURS} hours, with no card required. It ends automatically and cannot be restarted. One trial per
            person: creating extra accounts for more trials is not allowed.
          </li>
          <li>
            {PLANS.monthly.label}: {PLANS.monthly.price} charged on the day you subscribe, then automatically on the same day each month (or the last day of
            shorter months) until you cancel.
          </li>
          <li>
            {PLANS.halfyear.label}: {PLANS.halfyear.price} charged on the day you subscribe, then automatically every 6 months until you cancel.
          </li>
          <li>
            {PLANS.yearly.label}: {PLANS.yearly.price} charged on the day you subscribe, then automatically on the same date each year until you cancel.
          </li>
          <li>
            Custom builds (Build, your slip and AI-built tickets) are limited to 20 in any 24 hours during the trial, on the Monthly plan and with free
            access. The 6-month and Yearly plans have no limit.
          </li>
          <li>
            Cancel anytime in Settings &gt; Manage billing. Cancelling stops future renewals; you keep access until the end of the period you already paid
            for. Payments are non-refundable except where the law requires otherwise.
          </li>
          <li>We will give notice before any price change takes effect for your subscription.</li>
          <li>Payments are processed by Stripe. We never see or store your full card number.</li>
          <li>Members we invite may get free access, which we can end at any time.</li>
        </ul>
      </section>

      <section>
        <h2>9. Community rules</h2>
        <p>
          Your profile name, picture, bio, posts, likes and comments are visible to other members. Picks you build stay private unless you post them. You can
          only post picks you built inside {APP_NAME}, and only before their games start. Posts cannot be edited, and their results are marked automatically.
          Do not: import or claim picks from outside the app; harass, threaten or insult anyone; post hate speech, sexual content or anyone&apos;s personal
          information; impersonate others; spam; sell picks, promote other services or post referral codes; or encourage underage or irresponsible gambling.
          We may remove content and suspend or close accounts that break these rules, without refund. By posting, you let us display your content in the app.
        </p>
      </section>

      <section>
        <h2>10. Privacy</h2>
        <p>
          We collect your email, profile details, the picks you build or post, your activity in the app and your subscription status. We use this to run the
          app, keep it secure and contact you about your account. We do not sell your personal information. Payment details are handled by Stripe. Email{' '}
          {SUPPORT_EMAIL} to access or delete your data.
        </p>
      </section>

      <section>
        <h2>11. Trademarks</h2>
        <p>
          Team names, league names and player names are used only to identify games and statistics. All trademarks belong to their owners. {APP_NAME} is not
          affiliated with or endorsed by the NBA, NFL, NHL, any team or player, ESPN, StatMuse or any sportsbook.
        </p>
      </section>

      <section>
        <h2>12. Changes and termination</h2>
        <p>
          We may update these terms. If we make a material change, we will ask you to accept the new version before you continue. We may suspend or end
          access for anyone who breaks these terms. You may stop using the app and cancel at any time.
        </p>
      </section>

      <section>
        <h2>13. Governing law and contact</h2>
        <p>
          These terms are governed by the laws of the State of {GOVERNING_STATE}. Questions: {SUPPORT_EMAIL}.
        </p>
      </section>

      <p>
        <Link href="/login">Back</Link>
      </p>
    </article>
  );
}
