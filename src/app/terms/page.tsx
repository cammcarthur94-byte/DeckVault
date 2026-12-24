import type { Metadata } from "next";
import { LegalDocument } from "@/components/legal/legal-document";

const LAST_UPDATED = "December 24, 2026";

export const metadata: Metadata = {
  title: "Terms of Service",
  description:
    "Terms for using DeckLedger, including its Shopify app, card inventory, scanning, and marketplace sync services.",
};

export default function TermsOfServicePage() {
  return (
    <LegalDocument title="Terms of Service" lastUpdated={LAST_UPDATED}>
      <section>
        <h2>1. Agreement</h2>
        <p>
          These Terms of Service (&quot;Terms&quot;) govern use of DeckLedger
          (&quot;DeckLedger&quot;, &quot;we&quot;, &quot;us&quot;), including
          our Shopify app and our card inventory, scanning, pricing, listing,
          and marketplace sync services (the &quot;Service&quot;). By
          installing, accessing, or using the Service, you agree to these
          Terms. If you use the Service for a business, you confirm that you
          have authority to bind that business.
        </p>
      </section>

      <section>
        <h2>2. The Service</h2>
        <p>
          DeckLedger helps trading card businesses scan cards, manage
          inventory, create and sync listings, and track orders and stock
          across sales channels. Features may change, and some features depend
          on third-party services such as Shopify, card catalogs, and
          marketplaces.
        </p>
      </section>

      <section>
        <h2>3. Accounts and Shopify access</h2>
        <ul>
          <li>
            You must provide accurate account information and keep your
            credentials secure.
          </li>
          <li>
            You authorize DeckLedger to connect to your Shopify store and use
            the access you grant to provide the Service.
          </li>
          <li>
            You must have the right to install the app and grant the requested
            scopes for each store you connect.
          </li>
          <li>
            You are responsible for all activity under your workspace and for
            the actions of your team members.
          </li>
        </ul>
      </section>

      <section>
        <h2>4. Merchant responsibilities</h2>
        <ul>
          <li>
            Use the Service only for lawful business purposes and follow
            Shopify&apos;s terms, marketplace rules, and applicable law.
          </li>
          <li>
            Do not misuse the Service, attempt to bypass limits or security,
            reverse engineer protected parts, or interfere with other users.
          </li>
          <li>
            Do not upload malware, unlawful content, or data you do not have
            the right to process.
          </li>
          <li>
            Respond to customer privacy requests relayed through Shopify. The
            Service helps by recording <code>customers/data_request</code>{" "}
            webhooks and notifying you, but you remain responsible for
            answering the customer and meeting your legal deadlines.
          </li>
        </ul>
      </section>

      <section>
        <h2>5. Data protection and privacy</h2>
        <p>
          Our Privacy Policy explains what data the Service processes and how.
          For Shopify store and customer data, the merchant is the controller
          and DeckLedger is a processor acting on the merchant&apos;s
          instructions. The merchant is responsible for having a lawful basis
          to process customer data and for providing its own privacy notice to
          customers.
        </p>
        <p>
          DeckLedger processes Shopify data only to provide and secure the
          Service, does not sell personal data, and does not use it for
          advertising or automated decisions that have legal or similarly
          significant effects. We apply the security and retention practices
          described in the Privacy Policy and honor Shopify&apos;s{" "}
          <code>customers/data_request</code>, <code>customers/redact</code>,
          and <code>shop/redact</code> webhooks.
        </p>
      </section>

      <section>
        <h2>6. Third-party services</h2>
        <p>
          The Service connects with third-party services such as Shopify,
          Supabase, Vercel, Resend, Google Gemini, OpenAI, card catalogs, and
          marketplaces. Your use of those services is also governed by their
          terms and privacy policies. We are not responsible for third-party
          services, their availability, or their changes.
        </p>
      </section>

      <section>
        <h2>7. Fees</h2>
        <p>
          Fees apply only if you agree to a paid plan or a written order. If a
          plan is billed through Shopify, Shopify&apos;s billing terms apply.
        </p>
      </section>

      <section>
        <h2>8. Acceptable use</h2>
        <p>
          You may not use the Service to violate law, infringe rights,
          distribute spam, scrape or resell catalog data outside the Service,
          overload our systems, or help others do those things. We may limit or
          suspend access to protect the Service or other users.
        </p>
      </section>

      <section>
        <h2>9. Intellectual property and data ownership</h2>
        <p>
          DeckLedger retains all rights in the Service, including software,
          design, and documentation. You retain ownership of your business data
          and grant us a limited license to host, process, and transmit it only
          to provide the Service. Card images and card metadata are processed
          only to deliver the features you use.
        </p>
      </section>

      <section>
        <h2>10. Disclaimer</h2>
        <p>
          The Service is provided &quot;as is&quot; and &quot;as
          available&quot;. Card recognition, catalog data, pricing estimates,
          and marketplace sync results may contain errors or be delayed. To the
          extent permitted by law, we disclaim implied warranties of
          merchantability, fitness for a particular purpose, and
          non-infringement. You are responsible for reviewing listings, prices,
          and stock before publishing or selling.
        </p>
      </section>

      <section>
        <h2>11. Limitation of liability</h2>
        <p>
          To the extent permitted by law, DeckLedger is not liable for indirect,
          incidental, special, consequential, or punitive damages, or for lost
          profits, revenue, data, or goodwill. Our total liability for any claim
          related to the Service is limited to the amount you paid us for the
          Service in the 12 months before the claim, or 100 USD if you paid
          nothing. These limits do not apply where the law does not allow them.
        </p>
      </section>

      <section>
        <h2>12. Termination</h2>
        <p>
          You may stop using the Service at any time by uninstalling the
          Shopify app or disconnecting your store. We may suspend or end access
          if you breach these Terms or if needed to comply with law or protect
          the Service. After uninstall, we delete or anonymize shop data as
          described in the Privacy Policy.
        </p>
      </section>

      <section>
        <h2>13. Changes to these Terms</h2>
        <p>
          We may update these Terms from time to time. We will post the updated
          Terms on this page and change the date above. Continued use of the
          Service after an update means you accept the new Terms.
        </p>
      </section>

      <section>
        <h2>14. Governing law</h2>
        <p>
          These Terms are governed by the laws applicable at DeckLedger&apos;s
          principal place of business, without regard to conflict-of-laws
          rules. Any dispute will be handled by the courts located there,
          unless the law requires otherwise.
        </p>
      </section>

      <section>
        <h2>15. Contact</h2>
        <p>
          Questions about these Terms can be sent to{" "}
          <a href="mailto:support@deckledger.app">support@deckledger.app</a>.
        </p>
      </section>
    </LegalDocument>
  );
}
