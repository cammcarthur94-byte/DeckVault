import type { Metadata } from "next";
import { LegalDocument } from "@/components/legal/legal-document";

const LAST_UPDATED = "December 24, 2026";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "How DeckLedger processes Shopify store data, order data, and customer personal data for its Shopify app and inventory platform.",
};

export default function PrivacyPolicyPage() {
  return (
    <LegalDocument title="Privacy Policy" lastUpdated={LAST_UPDATED}>
      <section>
        <h2>Overview</h2>
        <p>
          This Privacy Policy explains how DeckLedger (&quot;DeckLedger&quot;,
          &quot;we&quot;, &quot;us&quot;) processes personal data when a
          merchant installs and uses our Shopify app and related services. Our
          app helps merchants manage trading card inventory, scan cards, create
          listings, and sync orders and stock across sales channels.
        </p>
        <p>
          For Shopify store data, the merchant is the controller and DeckLedger
          acts as a processor that handles data only to provide the app. We do
          not sell personal data. We do not use personal data for advertising or
          for automated decisions that have legal or similarly significant
          effects.
        </p>
      </section>

      <section>
        <h2>Shopify data we process</h2>
        <p>When a merchant connects a Shopify store, we process:</p>
        <ul>
          <li>
            <strong>Store information:</strong> Shopify shop ID, shop name,
            myshopify domain, primary domain, store currency, store contact
            email, and location details (location name, active status, city,
            province or state, and country).
          </li>
          <li>
            <strong>Authorization data:</strong> the Shopify OAuth access token,
            granted scopes, webhook subscription records, and sync status.
            Access tokens are encrypted at rest.
          </li>
          <li>
            <strong>Order, refund, and fulfillment data:</strong> order ID and
            number, order and refund dates, currency, totals, financial,
            fulfillment, and cancellation status, line items (card or item
            title, SKU, quantity, and unit price), and refund lines.
          </li>
          <li>
            <strong>Privacy request data:</strong> when Shopify sends a{" "}
            <code>customers/data_request</code> webhook, we store the customer
            email, Shopify customer ID, and the matching order references and
            order summary so the merchant can review and answer the request.
          </li>
          <li>
            <strong>Operational data:</strong> webhook delivery records, sync
            logs, and error records used to keep the connection healthy. Our
            logs do not include customer email, phone, name, or address.
          </li>
        </ul>
        <p>
          Shopify order webhooks can contain customer names, emails, phones,
          and billing or shipping addresses. We do not store these fields in
          order records. We keep only the order and line-item summary listed
          above, with no customer reference. We also do not request customer
          names, emails, phones, or addresses through the Shopify Admin API.
        </p>
      </section>

      <section>
        <h2>Other data we process</h2>
        <ul>
          <li>
            <strong>Workspace accounts:</strong> account email, name, role, and
            authentication data managed through Supabase Auth.
          </li>
          <li>
            <strong>Inventory, listing, and pricing data:</strong> card
            inventory records, locations, marketplace listing IDs, prices, and
            order picks created by the merchant in DeckLedger.
          </li>
          <li>
            <strong>Card scans:</strong> when the merchant uses card scanning,
            card images and extracted card metadata are processed. Card images
            may be sent to our AI vision providers (Google Gemini and OpenAI) to
            read card text and may be stored in Supabase Storage. Card images
            are not Shopify customer data.
          </li>
          <li>
            <strong>Usage and security data:</strong> scan counts, rate-limit
            records, request IDs, and technical logs.
          </li>
        </ul>
      </section>

      <section>
        <h2>How we use data</h2>
        <ul>
          <li>Connect the merchant&apos;s Shopify store and verify access.</li>
          <li>
            Read orders and refunds and deduct or restore stock in DeckLedger
            inventory.
          </li>
          <li>Show order, fulfillment, and refund status to the merchant.</li>
          <li>Create, update, and sync marketplace listings and prices.</li>
          <li>
            Receive and record Shopify privacy requests and send the merchant a
            notification email about a customer data request.
          </li>
          <li>Maintain security, prevent abuse, and troubleshoot errors.</li>
        </ul>
        <p>
          We process this data to perform our contract with the merchant,
          comply with legal duties, and pursue legitimate interests in security
          and reliability. We do not use Shopify customer data for any other
          purpose.
        </p>
      </section>

      <section>
        <h2>How we share data</h2>
        <p>
          We share data only as needed to run the service, with service
          providers that process it for us:
        </p>
        <ul>
          <li>
            <strong>Shopify</strong> — to receive orders and webhooks and to
            publish listings and stock through the Shopify Admin API.
          </li>
          <li>
            <strong>Supabase</strong> — database, authentication, and file
            storage for the app.
          </li>
          <li>
            <strong>Vercel</strong> — application hosting.
          </li>
          <li>
            <strong>Resend</strong> — sends privacy request notification emails
            to the merchant when configured.
          </li>
          <li>
            <strong>Google Gemini and OpenAI</strong> — process card images
            when the merchant uses card scanning. This does not include Shopify
            customer data.
          </li>
          <li>
            <strong>Other marketplaces the merchant connects</strong> — for
            example eBay, Wix, Square, WooCommerce, or Whatnot — to sync
            inventory and orders at the merchant&apos;s request.
          </li>
        </ul>
        <p>
          We may also disclose data when required by law, or to protect the
          rights and safety of our users and the public. We do not sell
          personal data.
        </p>
      </section>

      <section>
        <h2>Security</h2>
        <p>
          We use HTTPS/TLS for data in transit and rely on Supabase encryption
          at rest for stored data. Shopify access tokens are encrypted with
          AES-256-GCM before storage. Shopify webhooks are verified with
          HMAC-SHA256. Access to workspace data is limited by role and database
          row-level security.
        </p>
      </section>

      <section>
        <h2>Retention and deletion</h2>
        <ul>
          <li>
            Order, inventory, listing, and connection records are kept while
            the merchant uses the app.
          </li>
          <li>
            <strong>Privacy requests:</strong> pending requests are deleted 30
            days after we receive them, and handled requests are deleted 30
            days after the merchant marks them handled. When a merchant marks a
            request as handled, we also clear the stored customer email and
            order data.
          </li>
          <li>
            <strong>Uninstalled Shopify shops:</strong> when Shopify sends{" "}
            <code>shop/redact</code> after app uninstall, we immediately delete
            that shop&apos;s orders, published listing links, privacy requests,
            and stored credentials, and disconnect and anonymize the connection
            record. If <code>shop/redact</code> is not received, our scheduled
            retention cleanup deletes that shop&apos;s data 30 days after the
            uninstall.
          </li>
          <li>
            When Shopify sends <code>customers/redact</code>, we clear the
            stored customer reference and raw order summary for the matching
            orders and scrub matching privacy request records.
          </li>
          <li>
            A daily scheduled cleanup job enforces these 30-day periods. To
            request deletion of a workspace or a Shopify shop&apos;s remaining
            data, contact{" "}
            <a href="mailto:support@deckledger.app">support@deckledger.app</a>.
            We delete workspace data within 30 days of a verified request and
            respond within 30 days, except for records we must keep by law.
          </li>
        </ul>
      </section>

      <section>
        <h2>Your rights</h2>
        <p>
          Merchants can review and disconnect connected stores in the
          DeckLedger settings and can ask for a copy or deletion of their
          workspace data. If you are a customer of a Shopify store, please
          contact that merchant first. The merchant is responsible for
          answering your request, and DeckLedger supports the merchant through
          Shopify&apos;s privacy webhooks and the Privacy Requests view in the
          app.
        </p>
      </section>

      <section>
        <h2>Children</h2>
        <p>
          The service is not directed to children under 13, and we do not
          knowingly collect personal data from children.
        </p>
      </section>

      <section>
        <h2>Changes to this policy</h2>
        <p>
          We may update this policy to reflect changes in the app or the law.
          We will post the new version on this page and update the date at the
          top.
        </p>
      </section>

      <section>
        <h2>Contact</h2>
        <p>
          Questions about this policy or our data practices can be sent to{" "}
          <a href="mailto:support@deckledger.app">support@deckledger.app</a>.
        </p>
      </section>
    </LegalDocument>
  );
}
