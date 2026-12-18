# Enquiry-to-Quote Helper

A small demo that turns a customer enquiry into a **draft reply** and a **draft quote** for a local trade business. It is written in Node.js with no external dependencies.

The example business, **Cambrian Heating & Plumbing**, and all customers are fictional.

## Human-in-the-loop workflow

```
1. Enquiry arrives        A customer sends a message by email or website form.
        |
2. Script drafts          The script matches the enquiry to the price list and
                          drafts a reply and an itemised quote.
        |
3. Owner reviews          The owner checks the drafts, edits prices or wording,
                          and decides whether to send.
        |
4. Owner sends            Nothing is sent automatically. The owner stays in control.
```

The quote figures always come from the price list, never from guesswork, so the owner can trust the numbers in the draft.

## How it works

1. Reads the enquiry (`sample-enquiry.json`), the business details (`business.json`) and the price list (`price-list.csv`).
2. Looks for each price list item's keywords in the enquiry message, and picks up quantities such as "two new radiators".
3. Builds an itemised quote with subtotal, VAT (if the business is VAT registered) and total.
4. Drafts a friendly reply that lists the estimate and makes clear it is subject to checking the job.
5. Writes the drafts to the output folder for review.

If an enquiry does not match anything on the price list, the draft reply says the team will review it personally, and the quote notes that it needs pricing by hand.

### Offline demo mode and optional LLM

- **Offline demo mode (default):** with no API key, or with `--dry-run`, the reply is drafted with simple rules. The output is deterministic, so it is easy to demo without internet access.
- **LLM-assisted mode (optional):** if `GEMINI_API_KEY` is set and `--dry-run` is not used, the script sends the prompt template (`prompt-template.txt`) and the rule-based draft to the Gemini API to improve the wording. The model is told to keep every price exactly as it is. If the call fails, the script falls back to the offline draft.

## Files

```
quote-helper.mjs               The script
price-list.csv                 Sample price list with keywords for matching
business.json                  Sample business details (name, VAT, quote validity)
sample-enquiry.json            Sample enquiry: boiler replacement, two radiators, power flush
sample-enquiry-landlord.json   Second sample enquiry: gas safety certificate and dripping tap
prompt-template.txt            Prompt used in optional LLM-assisted mode
examples/                      Draft outputs from running both sample enquiries in dry-run mode
.env.example                   Optional API key template
.gitignore
```

## Running it

Requires Node.js 18 or newer. No `npm install` needed.

```bash
# Offline demo with the sample enquiry
node quote-helper.mjs --dry-run

# Second sample enquiry
node quote-helper.mjs --dry-run --enquiry sample-enquiry-landlord.json

# Your own files
node quote-helper.mjs --enquiry my-enquiry.json --prices my-prices.csv --out output

# Optional LLM-assisted wording
GEMINI_API_KEY=your_api_key_here node quote-helper.mjs

node quote-helper.mjs --help
```

## Sample output (dry run)

```
Mode: offline demo (dry run)
Matched 3 price list item(s).

  - Boiler replacement (supply and fit): £2,400.00
  - 2 x Radiator supply and fit: £360.00
  - Power flush of central heating system: £450.00

Subtotal: £3,210.00
VAT at 20%: £642.00
Estimated total: £3,852.00
```

See `examples/` for the full draft reply and quote files.

## Price list format

```csv
code,description,unit,unit_price_gbp,keywords
CHP-003,Radiator supply and fit,radiator,180.00,radiator|radiators
```

Keywords are separated by `|` and matched without regard to case.

## Limitations

- Matching is keyword based, so unusual wording may be missed. That is why the owner reviews every draft.
- It does not read emails or send anything. Connecting it to an inbox or form would be a follow-on step for a real deployment.
