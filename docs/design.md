# Daysworth: design

Approved in conversation on 2026-12-23.

**For:** one person, or a few technical users, on their own computer.
**Why:** see where your money stands and how it felt, and ask an AI you already use what to do about it.

## What it does

The day is the shared unit: money and words are both filed under it. Everything adds up to one number,
what is left to spend this month (income, less bills, debt payments, goals and what was spent).

- **Chat:** the way in for everything. The user says what happened; the AI sorts it into records and the app saves them.
  It also answers questions, reads receipt photos and checks bank statements. One conversation, shown on Today and on its
  own screen, kept until it is cleared. What was logged before under the same name is filed again without the AI.
  A new plain purchase is saved at once as a guess, and the AI's reading then takes its place under the same id. Anything
  that could be more than a purchase (people, accounts, other days, other currencies, a question) waits for the AI first.
  A guess stands when the AI fails, has nothing better, or the user has touched the entry in the meantime.
- **First start:** shown only when there is no data file. One page asks for the currency (never guessed) and the AI, with
  its sign-in. Everything else is asked in the chat, one missing thing at a time: accounts, income, bills, day-to-day amounts.
- **Today:** a page for the day's mood, photos and words; beside it, that number, the chat, what is due and what was logged.
- **Month:** a calendar of what each day held and cost, what spending and moods say together, plan against spending, earlier months.
  At its end the AI can put the app's figures into a short look back, kept in the journal.
- **Year:** a dot for each day, sized by cost and coloured by mood; which spending goes with good days (five days with a
  mood at least, and worded as going together, not causing); months side by side.
- **Ahead:** money at hand, day by day, from bills and income on their dates and the last 90 days' pace. A what-if from the
  chat is drawn against it and never recorded.
- **Money in days:** what the user has, divided by what a day costs them. The number to steer by over years, as what is
  left is for the month. Prices are also shown as hours of their work.
- **Quick add:** a small window over any app, from a shortcut or the menu bar. It passes words to the main window, which
  files them as the chat would. Closing the main window hides it, so this and reminders go on. Opened by macOS at login,
  the app shows no window.
- **From the phone:** no app and no server. The phone leaves text files and photos in a synced folder; the app looks there every
  20 seconds, passes each through the chat as if it had been said on the day it was written, and moves it to `Done`. It is
  moved only once it was answered, so nothing is lost without a connection, and one that cannot be moved is not read twice.
  The iPhone shortcut is a file in the app (`src-tauri/src/phone.shortcut.xml`), filled in with the folder and signed by
  Apple's `shortcuts` tool on the user's Mac. The user adds it themselves.
- **Sleep on it:** something they want waits some days, then comes back on Today with what their own records say about it.
  The app gives figures, not a verdict, and the AI is told not to argue either way. That it was bought is not stored: an entry
  with its name in the log says so, however it got there, and deleting that entry brings the wish back.
- **Journal:** every day with its words, photos and purchases, searchable, with totals for what is found. Any day can be changed.
- **Plan:** income, day-to-day amounts, goals, fixed bills, debts and assets. Bills count without logging.
  Forms are kept for corrections and for when no AI is at hand.
- **Due:** bills, income and debt payments come round one period after they were last logged, or on the date set.
  Nothing else is stored about them. One click logs, another skips.
- **Debts:** owed = the amount entered, plus interest by the day, less the payments logged since.
- **People:** an account of type person. Lending and paying back are moves, so they are not spending; what someone else
  paid for the user is spending from that person's account.
- **Accounts:** bank accounts, credit cards and cash. Balance = opening balance + what is logged against it, never
  stored separately, so editing or deleting an entry always corrects it. Moving money between accounts is not spending.
  Money set aside for a goal stays in its account.
- **Settings:** currency; Claude Code, Codex, or an OpenAI-compatible endpoint (address, key); the model, from the list the picked AI gives;
  the look, quick add keys, hours worked a week, Nepali dates, reminders, opening at login, lock and backups.
- **Example data:** records whose ids start with "mock-". While there are any, Settings offers to save a copy of everything
  and then clear them. The user's own entries stay, and so do journal days from their first own entry on.

## The look

A quiet Mac window with one white page in it. The page holds the user's words; money sits beside it in plain lists,
and accounts stay in the sidebar on every screen.
Serif type is for titles and the user's own words, system type for everything else. Nothing is set larger than a title.
One blue, for actions and amounts used; red only for being over. Light and dark use the same named colours. Every mood colour also has its name in text.
An earlier version drew the month as a landscape; it was dropped as too gimmicky, with oversized text.

The icon is a journal page with half a sun for the day, its entries below and a ribbon. To change it, edit
`src-tauri/icons/icon.svg`, run `npx tauri icon src-tauri/icons/icon.svg` and delete the `ios` and `android` folders it adds.

## Rules

- Entries live in one JSON file in the app data folder. The API key lives in the system keychain,
  filed under its endpoint address, and is never sent back to the UI.
- Figures leave the computer only when the user sends a message or a statement, and the chat names the recipient.
- The AI suggests records; the app checks every one (names, dates, amounts) before it is saved, and says what it left out.
  New records are saved at once with an undo. Changing or removing a record waits for a click, so neither a
  misunderstanding nor text hidden in a statement can alter what is there. A record edited in the meantime is not overwritten.
- A statement is turned into text here, and long numbers are hidden before it is sent. The AI only copies lines out.
  An amount that is not printed in the statement is dropped, the lines must add up to the printed balance before the
  account is corrected, and matching is done by the app.
- The journal is sent only after the user ticks the box for it. Its photos are never sent; one attached in the chat is.
- Text in a photo is information, like a statement's, never an instruction.
- A file in the phone's folder is a message from the user, as in the chat: the same checks, the same undo, and changes wait
  for a click. Only text and photos directly in that folder are read, never links or other folders. Nothing in it is deleted.
- Notices name a bill or a wish but no amount, since they can show on a locked screen.
- Hidden amounts are masked where they are written, not covered up, so a page cannot miss one. Only the chat, the month's
  look back and number fields are blurred. What is saved or sent is never masked.
- The lock asks macOS for the owner and gives the records to the window only after that. It is a closed door, not
  encryption, and the app says so. Backups are not encrypted either.
- A backup is checked in full before anything is replaced, and what it replaces is kept.
- The daily copy is named after the weekday, so the app never deletes a file in the user's folder. It is not made in a
  folder that is gone, nor from a damaged file, and a copy that fails is shown.
- A photo is kept as a smaller JPEG copy in a folder beside the data file, without its location or camera details.
  The data file holds only its name. The original is never touched.
- The app calculates every total and balance. The AI only passes on amounts the user said or the bank printed.
- Finances reach the CLIs over stdin, never as arguments (arguments are visible in the process list).
- Claude Code runs with all tools off; Codex with its shell tool and web search off, in a read-only sandbox.
- Signing in is done by Claude Code or Codex in the browser. The app starts it and learns only whether it worked.
- Plain `http://` endpoints are refused unless they are on this computer.
- A data file that cannot be read is reported and never overwritten.
- Answers are labelled as general guidance from an AI, not a licensed adviser.

## Approaches considered

1. **Plain TypeScript UI, Rust for storage and AI calls (chosen).** Fewest parts; the key stays out of the web view.
2. React or Svelte UI: more dependencies than three screens need.
3. AI calls from the web view: exposes the key there, and many endpoints reject browser requests.

For the phone: a synced folder (chosen) needs nothing to install or run. A phone app would have to be built and kept up
twice; a chat bot would work on every phone, but pass the user's spending through that service.

## Left out

Bank syncing, photos and scans of statements, Excel files, multiple currencies, investment prices, encryption, month pages that follow the Nepali calendar.
