import { Trans } from "@lingui/react/macro";

/** The way from a report's pop-up to the same rows in Transactions, filtered. */
export function OpenInTransactions({ onOpen }: { onOpen: () => void }) {
  return (
    <p className="behind-open-all">
      <button type="button" className="primary" onClick={onOpen}>
        <Trans comment="Button on a report's list of transactions: goes to the Transactions screen with the same filters on. See GLOSSARY.md">
          Open in Transactions
        </Trans>
      </button>
    </p>
  );
}
