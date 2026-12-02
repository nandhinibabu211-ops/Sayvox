# How Sayvox works

## 1. Speak → text (speech recognition)

1. **Hold the shortcut and speak.** Your microphone audio goes through Sayvox's server to a
   speech-to-text model on OpenRouter (Gemini 3.1 Pro; ElevenLabs Scribe v2 runs alongside and
   is used if Gemini is slow or fails, and for the live text while you speak). Sayvox measures how long the audio is for your usage limit and never stores it.
   It also counts how many characters were spoken and written (the number only, never the text).
2. **Let go.** The model writes what you said. While you speak, the text so far appears in
   the overlay every couple of seconds.
3. **Sayvox shapes the text** by the mode (section 3) and types it where your cursor is.

## 2. Languages: Settings → General → Language

| Setting | You say | You get |
| --- | --- | --- |
| **Auto-detect** (default) | Any language | English: a structured prompt, or plain English for messages and notes |
| **English**, **English (India)** | English | English |
| **Tamil** | Tamil | Prompts in English; messages and notes in Tamil script (தமிழ்) |
| **Tanglish** | Tamil + English mixed | Same as Auto-detect |
| **Hinglish** | Hindi + English mixed | Same as Auto-detect |

Dictation sends everything except a few words of plain English to the AI, in any app. The AI
writes a structured English prompt unless the words are clearly a message or note, which become
plain English. Email mode keeps your language (Tanglish becomes English). The **English**
shortcut/mode translates into plain English.

Words it keeps mishearing (names, products): add them in Settings → Dictionary. They go to the
speech model and to the AI, which fixes clear mishearings of them.

## 3. Modes: what Sayvox does with your words

| Mode | Result | Picked when |
| --- | --- | --- |
| **Dictation** | A structured English prompt; messages and notes as clean English | Most apps (Notepad, Word, browser forms) |
| **Prompt** | A structured prompt | ChatGPT, Claude, Cursor, VS Code |
| **Email** | A tidy email or chat message | Gmail, Outlook, Slack, Teams, WhatsApp |
| **English** | Whatever you said, in natural English | The translate shortcut (below), or chosen by hand |

Change the mode per app in Settings → Modes, or click the mode badge in the overlay while you
speak (it cycles Dictation → Prompt → Email → English for that one dictation).

## 4. Shortcuts (no clicking)

| Hold | Then | Result |
| --- | --- | --- |
| **Ctrl + Shift** | speak, let go | Text in the mode for this app, in your language, typed at the cursor |
| **Ctrl + Alt** | speak (any language), let go | English text, typed at the cursor |

- Both are changeable in Settings → General (two modifier keys each: Ctrl+Shift, Ctrl+Alt,
  Alt+Shift, Ctrl+Win, Shift+Win). The two must differ; the English one can be turned off.
- Letter shortcuts such as Ctrl+T aren't offered: holding a letter would also type it or
  trigger the app's own shortcut (Ctrl+T opens a new browser tab).
- A quick tap is ignored; pressing another key while holding cancels.
- If "Review before insert" is on, Enter inserts the AI text and Esc discards it.

**In the browser (`/app`):** hold the button or the **Space bar**, speak, let go, then **Copy**.
Pick the mode (including English) and your language at the top of the page.

## Updates

When a new version is ready, Sayvox downloads it in the background and shows **Update
available** in the Sayvox window (never in the middle of a dictation). Click **Update**:
Sayvox closes, installs it and opens again in a few seconds, with your settings kept.
**Later** asks again in 4 hours. Every update package is signed and checked before it
installs. Staging builds update from every merge to `main` (docs/runbooks/release.md).

## Plans and pay as you go

One **prompt** is one dictation (hold, speak, let go).

| Plan | Price | Prompts | Fair-use audio |
| --- | --- | --- | --- |
| Free trial | ₹0 | 50, once per account | 10 min a day, 120 a month |
| Basic | ₹500 / month | 500 a month | 60 min a day, 600 a month |
| Unlimited | ₹999 / month | no limit | 180 min a day, 3,000 a month |
| Pay as you go | ₹100 for 100 prompts (₹1 each) | used after the plan's prompts run out | up to 5 min per prompt |

- Buy a plan or a top-up in the app: Settings → Usage & Plan. Payment happens on Razorpay's
  page in your browser; the plan or credits appear when Razorpay confirms.
- A credit is used when the dictation's audio is processed; a dictation that fails gives it back.
- Prompt limits switch on only once payments are set up on the server (Razorpay keys, plan ids
  and webhook). Until then everyone has just the fair-use minutes. Admin accounts
  (`ADMIN_EMAILS`) never have a prompt limit.
- Server settings: `RAZORPAY_PLAN_IDS` (`{"basic":"plan_…","unlimited":"plan_…"}`, plans made in
  the Razorpay dashboard at ₹500 and ₹999 a month), `CREDIT_PACK_PROMPTS` (100) and
  `CREDIT_PACK_PAISE` (10000). The Razorpay webhook needs the `subscription.*` and
  `payment_link.paid`, `payment_link.expired`, `payment_link.cancelled` events.

## Admin page (`/admin`)

For the Sayvox owner: per user, their plan and pay-as-you-go credits left, how many prompts (dictations), AI rewrites, characters spoken
and written, tokens, audio minutes and cost, for the last 1, 7, 30, 90 or 365 days, plus a
daily table. Only the emails listed in the API's `ADMIN_EMAILS` setting (Terraform variable
`admin_emails`, comma-separated) can open it; everyone else gets "This account isn't an admin".
It shows counts only: Sayvox never stores what anyone said.
