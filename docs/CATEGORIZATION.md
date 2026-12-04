# Statement categorization

The statement review shows the original description, normalized merchant, suggestion source, and the reason for the suggestion. The confidence labels describe the match method. They do not represent probabilities. The ledger changes when the user confirms eligible rows.

## Merchant identity and precedence

The normalizer removes recognizable payment rail markers, payment gateway prefixes, and labeled or positional references. It handles UPI, NEFT, IMPS, RTGS, POS, ATM, ACH, NACH, and card prefixes. It preserves the source description and keeps payment channel and reference separate from the merchant key. Payment handles suppress inferred merchant history and dictionary matching. Unknown names remain distinct. The normalizer uses exact keys and phrase boundaries rather than fuzzy name similarity.

| Order | Evidence                          | Review behavior                                                                                                             |
| ----- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 1     | A category the user selected      | Preserved through preview refresh and bulk actions unless the user confirms replacement                                     |
| 2     | An active workspace merchant rule | Highest priority wins, then account scope and exact matching. Equal-ranked disagreements require review                     |
| 3     | Consistent manual history         | At least three compatible manual postings for the same account, direction, and exact merchant. Disagreement requires review |
| 4     | An exact known merchant           | Suggests an available category and subcategory. The user reviews the suggestion                                             |
| 5     | A specific description phrase     | Suggests a category for phrases such as monthly rent, salary credit, bank charges, and loan interest                        |
| 6     | No reliable evidence              | Ask the user to classify or exclude the row                                                                                 |

Built-in examples include Swiggy, BigBasket, Amazon, Uber, IRCTC, Airtel, Apollo Pharmacy, Coursera, LIC, and Netflix. The matcher resolves category labels to active IDs in the workspace and abstains when the target cannot be resolved. It leaves workspace categories as configured. Bank labels and merchant names are independent of verified bank layout support.

Movement checks precede category matching. Refunds require an original expense. Clear transfers and card repayments require the other account and may match a previously booked opposite statement side. Cash movements, reversals, principal repayments, and other ambiguous rows require review. Use the existing loan, event, and vendor workflows when financial relationships need to be created.

## Manual review and preferences

1. Sign in to a fictional workspace and open **Statement Import**. Upload one of the sample statements in the [statement guide](STATEMENT_IMPORT.md), then validate the mapping.
2. In review, use **Suggestion source**, **Low confidence**, or **Uncategorized** to find rows for review. Open **Source** to read an overlap explanation alongside the original description.
3. Choose **Edit** to set the type and category. Select **Always categorize matching transactions this way** to remember a clear merchant. Confirm the import to save the preference with the posted row. Exclude a row or discard the draft to skip learning from it.
4. Open **Manage merchant rules** to add, edit, disable, or delete a rule. The current draft shows matching row counts and overlapping rule targets. Select unconfirmed rows and use **Apply merchant rules** or **Assign category**. Confirm replacement to include explicitly reviewed categories in a bulk change.
5. Inspect the posted batch and use **Undo import** if eligible. An explicitly remembered merchant preference remains an editable workspace rule after undo. An inferred preference is recomputed from qualifying manual postings.

## Optional provider contract

The backend gateway is disabled by default. It has an internal deterministic fixture adapter and is independent of any external provider or credentials. The gateway requires caller-verified per-workspace consent and an explicit enable flag. It accepts curated labels and candidate IDs, deduplicates requests, caps the batch and request rates, supports abstention, and aborts an attempt when its deadline expires. Invalid, unavailable, conflicting, or out-of-scope responses fall back to local review. Provider output cannot execute actions or commit ledger entries.

The gateway accepts only exact catalog labels. An arbitrary statement instruction, payment handle, reference, account identifier, or email fails that allowlist. Before approving an external adapter, verify the consent and opt-out controls, map workspace category IDs to opaque per-request codes, and apply a separate token and spend budget before requesting a batch. Meter input and output tokens against the provider's published prices in effect at evaluation. Count retries and failed requests toward request limits. Keep any future cache bounded, short-lived, workspace-scoped, and keyed by the minimized label and eligible category set. [Security review](SECURITY_REVIEW.md)
