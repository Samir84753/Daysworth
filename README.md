# Daysworth

A desktop app that keeps your money and your journal on the same page. Tell the chat what happened, in your own words,
and Claude Code, Codex or your own OpenAI-compatible endpoint sorts it into accounts, spending, bills, debts, goals
and your journal. The month then shows what each day held, what it cost and what you have left.

## Run it

Needs Node 24+, Rust, and on macOS the Xcode command line tools.

    npm install
    npm run tauri dev      # run while developing
    npm run tauri build    # make an installable app
    npm test               # calculations, storage and AI connections

If Rust came from Homebrew's `rustup`, put it on your PATH first:

    export PATH="$(brew --prefix rustup)/bin:$PATH"

## The first start

The app asks for two things: your currency, and which AI to use, with its sign-in on the same page. Then the chat opens
and asks what you have, earn, pay regularly, owe and are saving for. Say as much or as little as you like. Both choices
can be changed in Settings; a new currency changes the symbol only.

## Tell the chat

The chat is on Today and has its own screen. For example:

- "I have 5,200 in my bank account and 60 in cash. My salary is 3,100 on the 1st, and rent is 1,350."
- "Lunch 14 on the card, and 30 for groceries yesterday."
- "The noodle bar was actually 28."
- "Lent Ram 500 from cash. Sita paid my dinner, 800." People get a running balance, beside your accounts.
- "What if I buy a bike for 300,000 in March?" Nothing is recorded: the app draws your money with and without it.
- "I want headphones for 12,000." You sleep on it, see below.

New things are saved at once and listed with an Undo. Anything that changes or removes what is already there waits for
your click. You can also click any entry to correct it, and "Add by hand" on Today and Plan works without an AI.

Rent, salary and other regular payments show under "Due" on Today when their day comes: press Paid or Received, or Skip.
They are already in your plan, so logging them does not count them twice. A debt goes down with each payment, with
interest added by the day, so it can differ a little from the lender's figure. Correct it any time.

A plain purchase, such as "160 for milk tea", is logged at once. If you have logged it before, it is filed the same way
without the AI. If it is new, the AI checks it in the background and puts it in the right part of your plan, or asks you
when it was not a purchase after all. Without a connection the entry stays as you typed it. The conversation is kept until
you clear it.

A photo of a receipt works too: press "Receipt or statement", paste it, or drop it anywhere on the window. It goes to your AI with the message, and a
smaller copy stays on that day's journal page.

## Quick add

Press Control Option D in any app (you can change the keys in Settings), type what happened and press Return. It is also
in the menu bar. Closing the window keeps Daysworth there, so quick add and reminders go on working. Turn on "At
login" in Settings to have it there from the start, without a window (Mac only). To stop it, choose Quit Daysworth from
the menu bar.

## From your phone

There is no phone app. Your phone leaves a line of text or a photo in a folder that both devices see, and Daysworth takes
it in, files it under the day you wrote it and moves the file to a `Done` folder. It does so while it is open and
unlocked on your computer. Until then everything waits in the folder. Choose the folder in Settings, "From your phone".

- **iPhone:** choose a folder in iCloud Drive and press "Make the iPhone shortcut" (Mac only), then Add Shortcut. It
  reaches your iPhone through iCloud. Say "Hey Siri, Daysworth", tap it, or share a photo of a receipt to it.
- **Android:** choose a folder that Google Drive or Dropbox keeps on your computer. Share photos to it from your phone.
  For text, use anything that saves a `.txt` file there, such as an IFTTT note widget for Dropbox, or MacroDroid.

It takes `.txt`, `.jpg`, `.png`, `.heic` and `.webp` files, one message in each, and leaves everything else alone. macOS may ask
whether Daysworth may open the folder. What you send lies in that cloud service until you delete it, also in `Done`.

## Sleep on it

Tell the chat what you are tempted by. After three days, or a week if it costs more than a week of living, it comes back
on Today with what it costs in days of living and working time, what it leaves for the month, how similar things turned
out by your own marks, and whether you first wanted it on a rough day. Say when to ask again if you want another date.
Press "I bought it", "Wait a week" or "Let it go". Ahead lists what is waiting and adds up what you let go.

## Someone is looking

Press Command Shift H, or the eye beside Accounts, to hide every amount. The chat is blurred until you point at it. Words
you wrote in the journal stay as they are.

## The longer view

- **Today** says how long what you have would last with nothing coming in. Prices also show as hours of your work.
- **Month** can write a look back at the month from the app's own figures. It is kept in the journal.
- **Year** shows every day as a dot: its size is what the day cost, its colour how it felt. Below are the kinds of
  spending that go with your good days, and each month side by side.
- **Ahead** draws the next one to five years from your plan, with any what-ifs on top. Move the amount or the date to see
  what changes.

The search in Journal also finds entries and adds them up. In Settings: light or dark, Nepali dates (Bikram Sambat)
beside the others, reminders, a lock with Touch ID or your password, and backups.

## Check a bank statement

Press "Receipt or statement" in the chat and pick a PDF (locked ones too) or CSV, or drop it on the window. The app takes the text out on this computer,
hides long numbers such as account and card numbers, and sends the rest to your AI, which only copies the lines out.
The app then checks that every amount is printed in the statement and that they add up to its balance, and compares
them with your log. You see what is missing, different or not on the statement, and pick what to save.

Not supported: photos and scans of statements, Excel files (save them as CSV), and statements with only Bikram Sambat dates.

## Choose an AI

| In Settings | You need |
|---|---|
| Claude Code | `claude` installed |
| Codex | `codex` installed |
| Custom endpoint | An address ending in `/v1`, a model, and a key if the service wants one. Ollama: `http://localhost:11434/v1` |

Settings lists the models the picked AI offers. Each AI keeps its own choice, and "Default" follows whatever the AI
recommends. A service that does not list its models still works: type the model's name.

If Claude Code or Codex is signed out, the chat and Settings show a button that opens its own sign-in page in your
browser. The app never sees your password.

## Where things are kept

- Entries: `finances.json` in the app data folder (macOS: `~/Library/Application Support/local.financial-planner.desktop/`).
  The folder and the keychain entry keep the app's first name, so nothing had to move when it became Daysworth.
  It is plain text, readable by your user account only.
  The journal is in the same file.
- Photos: smaller copies in the `photos` folder beside it. Those you add to the journal are never sent to an AI. A
  photo you attach in the chat is.
- Backup: "Back up to a file" in Settings puts everything, photos too, in one file. Restoring replaces what is there and
  keeps the old entries as `finances.before-restore.json`. Each time the app opens it also copies the entries, without
  photos, to `finances.backup.json`.
- Daily backup: choose a folder in Settings and the same kind of file is saved there once a day, one for each weekday, so
  the last seven days are kept. If a copy cannot be made, the app says so.
- The lock keeps people out of the app. It does not encrypt the entries or the backup, so keep backups somewhere safe.
- API key: the system keychain.
- Conversations are in the same file as your entries, up to the last 200 messages. Your account names and balances, your plan and the last 90 days of
  spending go to the AI you picked with each message, with the latest part of the conversation. Your moods and journal go only if you tick "Include my journal
  from the last 30 days". The month's look back follows the same tick. A statement's text goes only when you press "Check it",
  and the file is not kept.

Answers are general guidance from an AI, not licensed financial advice. Design notes: [docs/design.md](docs/design.md).
