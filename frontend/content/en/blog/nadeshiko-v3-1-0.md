---
title: "v3.1.0 - Grammar search, My Vocabulary, i+1 sentences and Card Health"
description: "Search by grammar and combine patterns, tell Nadeshiko which words you know, find sentences with just one new word, and fix the Anki cards you keep failing."
date: 2026-12-16T00:00:00Z
---

# Nadeshiko v3.1.0 - Grammar search, My Vocabulary, i+1 sentences and Card Health

A new update is here! This one brings new ways to find exactly what you're looking for, and it's the first step toward a Nadeshiko that adapts to how you learn.

This post goes a bit deeper than the announcement email: how each feature works, a few tips, and the full list of smaller changes.

---

## 🧩 Search by Grammar

Sometimes what you're after isn't a word but a structure: how people actually use 〜ながら, or when they pick 〜たら over 〜ば.

With **Grammar Search** you can look up around 500 grammar points, from N5 to N1. Type `grammar:` in the search bar and a list opens. Narrow it down by typing the pattern (`ながら`), what it means (`while`) or a level (`N5`), then pick one. If you know the name, type it straight in: `grammar:nagara` and `grammar:ながら` both work.

You can also combine them. Here's what each example finds:

- **Two patterns at once:** `grammar:nagara grammar:tai` finds sentences with both, like 富士山を見ながら鰻が食べたくなった ("I just got this urge to eat eel while gazing at Mt. Fuji").
- **A pattern tied to a word:** `grammar:te-shimau@忘れる` gives you 忘れちゃったの? ("Have you forgotten?") and every other way of saying "I forgot."
- **Leave one out:** `grammar:tara -grammar:ba` shows たら conditionals with no ば mixed in, like 終わったら デートの続きしてあげるから 待ってなさい。 ("We'll continue our date when I'm done, so just wait here.")
- **Mix it with words and filters:** `行く grammar:tai len:<15` gives you short lines like 行きたいか ("You want to go?").

A few details:

- **Combine and exclude:** every `grammar:` you add has to be in the sentence, and a `-` in front leaves a point out. You can use up to 5 of each.
- **Tie a point to a word:** add `@` and the word in its dictionary form. Nadeshiko then looks for the grammar on that word, not just anywhere in the sentence.
- **Edit as you go:** each filter becomes a chip, and Backspace turns it back into text.

Grammar is harder to detect than words, and we fixed a lot of wrong matches before this release. It can still miss a few, so if you spot one, let us know.

[Try grammar:nagara grammar:tai →](/search?grammar=nagara,tai)

![Grammar filters as chips: 〜ながら, 〜たい, 忘れる combined with 〜てしまう, 〜たら, 〜ば excluded, 行く combined with 〜たい, and sentences of at least 16 characters](/images/blog/v3-1-0-grammar.webp)

---

## 📚 My Vocabulary

Until now, Nadeshiko knew nothing about you. **My Vocabulary** changes that: it's a place to keep track of the words you know, the ones you're learning, and the ones you'd rather ignore.

There are a few ways to fill it in:

- **Anki:** pick a deck and note type, and Nadeshiko reads your cards through AnkiConnect. Cards with an interval of 21 days or more count as known, the rest as learning, and unreviewed cards stay as new. You can change the interval and leave out new or suspended cards. Once it's set up, Nadeshiko refreshes your words from Anki on its own, at most once a day, whenever Anki is open.
- **JPDB, WaniKani or Jiten:** use your JPDB API key or reviews.json, a WaniKani read-only token (you choose which SRS stage counts as known), or a Jiten JSON export. Keys are never stored on Nadeshiko.
- **A plain list:** one word per line, or an Anki .txt, TSV or CSV export, where the first column is read as the word.
- **Pick your level:** no list? Choose roughly how much Japanese you know, from N5 to advanced.
- **Word Sets:** add groups like JLPT levels, common expressions or katakana loanwords, so words you never formally studied still count.
- **As you search:** mark any word as known, learning or ignored from the dictionary popup.

**A tip for Anki imports:** the setting that matters most is the **word field**. Many mining note types put the sentence first, and if Nadeshiko reads sentences instead of words, almost nothing matches. Nadeshiko now picks the field that looks like words, and if fewer than 20% of your cards match, it warns you next to the word field instead of reporting success. If you see that warning, choose the field that holds just the word and import again.

Cards that can't be matched go to a **To review** list, with the reason for each one. You can pick the right dictionary entry, or dismiss the non-words in one click.

A few more things live here:

- **Related forms:** if you know 約束, お約束 can count as known too. You choose which kinds count, like 〜さ or 〜そう.
- **Common words:** if very common words are missing (often ones you learned before Anki), you can mark them as known in one click.
- **Export:** download your words as a JSON backup, or as a plain .txt list.

It doesn't have to be perfect from the start. The more Nadeshiko knows about you, the better everything below works.

[Set up My Vocabulary →](/tools/vocabulary)

---

## 🌱 Sentences With Just One New Word (i+1)

The sentences you learn the most from are the ones where you understand everything except one word. Learners call this i+1, and now that Nadeshiko knows your vocabulary, it can find them for you.

Open the search filters and choose your challenge:

- **i+0:** you know every word. Great for review and reading faster.
- **i+1:** exactly one new word, highlighted so you spot it right away.
- **i+2 and i+3:** two or three new words, for when you're feeling brave.

Words you know, related forms of them, and words you've ignored (handy for names) don't count as new. Levels with no sentences for your search are greyed out. And i+1 works together with grammar search, so `grammar:tai` with i+1 shows 〜たい sentences where only one word is new to you.

Your vocabulary is also starting to show up across the site. It's still in beta, so expect it to change:

- **Coverage on every title:** each title on the [media page](/media) shows how much of its vocabulary you know, how its sentences split into i+0, i+1, i+2 and 3+, and a difficulty from Beginner to Expert. Sort by your coverage, or show only titles on your AniList or MyAnimeList list.
- **Episode by episode:** the same numbers for each episode, plus a shortcut to its i+1 sentences, sorted by coverage if you like. With your anime list connected, the title page also shows your next episode.

![Search for 今日 with All, i+0, i+1, i+2 and i+3 tabs, and the new word highlighted in each sentence](/images/blog/v3-1-0-i1.webp)

---

## 🩺 Card Health

Every Anki user knows the feeling: a card you fail again and again until Anki tags it as a **leech**. Often the word isn't the problem, it's the sentence you learned it from.

Card Health finds your leeches, the cards close to becoming one, and the ones you failed recently, with the most urgent first. You can filter by cards due this week, leeches, or frequent lapses (at least half your Anki leech threshold).

For each card, you can:

- **Pick a new sentence:** choose from suggested Nadeshiko clips, or search for more.
- **Choose what to replace:** the sentence, translation, audio, image, source or word audio. You can also remove the leech tag or unsuspend the card.
- **Undo anytime:** undo a rescue for 7 days, or restore the card you originally mined.

Undo puts back what the card had right before that rescue. Restore original puts back the card you first mined, with no time limit, since Nadeshiko keeps a copy of what the first rescue replaced. You can delete those copies, or your rescue history, in Card Health's settings.

Afterwards, it tracks how the card does in your reviews: how many you passed before and after the rescue, and whether it's improving or recovered. After five rescues that can be judged, you also get a summary. A rescued card leaves the list until you fail it again.

A separate **Cleanup** tab catches other problems:

- missing words, sentences, sentence audio, word audio or images,
- media files Anki can't find,
- possible duplicates (another note with the same word and reading),
- sentences where the word may not appear,
- sentences with words you don't know yet, based on My Vocabulary.

**What you need:** Anki on desktop with the AnkiConnect add-on (code 2055492159). If Anki isn't connected, Card Health shows the setup steps. Safari blocks the connection to AnkiConnect, so use Firefox, Chrome or Brave. The first check runs on your computer and doesn't change your cards. Your last results are saved to your account, so you can look at them anywhere, but changes need Anki open.

Card Health is still in beta, so expect some checks to get better over time.

[Open Card Health →](/tools/card-health)

![Card Health listing leeches and cards with frequent lapses, the most urgent first, each with a Rescue action](/images/blog/v3-1-0-card-health.webp)

---

## ✨ And a Lot More

There were plenty of smaller changes too. Here they are, grouped so they're easy to skim:

**Search**

- **Filters as you type:** type `exact:`, `contains:`, `exclude:`, `grammar:` or `len:` right in the search bar. They turn into chips, and copying the search bar gives you the whole search back as text. `len:` takes `<15`, `5-20` or `>40`, or pick short, medium or long from the menu.
- **Quick action:** choose what the Add button on each sentence does (open the menu, add to your last Anki card, pick an Anki card, or save to your last collection), so your most-used action is always one click away.
- **Listening Mode:** segment actions and their windows are now available while you listen.
- **Empty searches:** if nothing comes up, Nadeshiko now suggests other spellings, other titles, or the anime you typed. A search inside one title or episode that finds nothing offers to search everywhere else.
- **Anki furigana:** paste a word like 冴[さ]える and the furigana is removed for you.
- **Exact and contains:** exact searches also match whole phrases in the translations, and `contains:` now includes the exact phrase too.
- **Only anime I've watched:** this filter and the spoiler guard now stay on as you move from one search to the next.

**Dictionary**

- **A new dictionary box:** your own dictionaries are stacked like in Yomitan, each under its name, and the word's kanji sit next to the definitions with their readings and meanings. You can collapse the box by default from its settings.
- **Conjugations:** open the conjugation table for any verb or adjective and click a form to search for it.
- **Search in English:** look up "eat" and get 食べる, 食う, 召し上がる and more.
- **Spellings and related words:** the entry shows how often each spelling of a word is used, and definitions link to related and opposite words.
- **Kanji dictionaries:** the Yomitan kanji dictionaries you uploaded now show on the kanji card.
- **Custom dictionaries:** free accounts can now upload 5 instead of 3.

**Anki**

- **One button per form:** the word card can add the dictionary form, the kana, or the form used in the sentence, and shows the state of the card you already have (new, learning, review, suspended).
- **Anki settings:** preview your card, and set custom tags, the sentence audio volume, and hiragana or katakana readings.
- **Clearer errors:** Nadeshiko warns you when the deck or note type you picked doesn't exist in Anki, when you're on a phone (sending cards needs the computer where Anki is open), and when you're on Safari, which blocks AnkiConnect.
- **Only what actually got exported:** a word is saved as mined only once Anki confirms the card.

**Tools**

- **Tools menu:** Vocabulary, Kanji, Card Health, Dictionaries, Collections and Anki sync now live together under Tools. If you used to find them in Settings or under /studio, they're at /tools now, and old /studio links still work.
- **Kanji progress:** a new [Kanji page](/tools/kanji) shows how well you know each kanji, based on your words and your Anki reviews, and can play back how that changed over time.

**Media**

- **Title cards:** the media list shows each title's synopsis, words, characters and average sentence length, with square covers for audiobooks and YouTube.
- **Episode pages:** each episode has its own page with its figures (speaking time, words, kanji, speed, difficulty), a timeline of where its words come up, and its word and kanji lists, where you can mark words as known.
- **Recently Added:** filter the list on the home page by category.

**Site and account**

- **Polls:** [polls](/polls) are open to everyone who's signed in, with a new Community menu for polls and requests.
- **Notifications:** you'll hear when a report you sent is fixed, or when a request you voted for is declined or merged into another one.
- **Requests:** a request filed with an AniList link and one with a MyAnimeList link for the same anime now count as the same request.

And, as always, a long list of bug fixes, from search highlights that didn't line up with words to episode numbers that didn't start at 1.

---

## ❤️ Supporting Nadeshiko

Our Patrons are a big reason we could put so much time into this update. Thank you!

With 3.1.0, those memberships have a new name: **Nadeshiko Plus**. On top of boosts and the anime list features, Plus now includes:

- **Unlimited** grammar and i+1 searches
- **Unlimited** Card Health rescues, with i+1 suggestions and difficulty checks
- **Up to 15** custom dictionaries
- **Unlimited** word alerts

Everything new in this update also works on a free account, with daily limits:

| | Free (signed in) | Plus |
|---|---|---|
| Grammar searches | 5 a day | Unlimited |
| i+1 searches | 10 a day | Unlimited |
| Card Health rescues | 10 a day | Unlimited |
| Custom dictionaries | 5 | 15 |
| Active word alerts | 20 | Unlimited |

Daily limits reset at midnight UTC. Repeating the same grammar or i+1 search doesn't use another one, and finding cards in Card Health is free; only rescues count.

Curious? Seed, the $5 tier, is [free for 7 days](/plus) on Patreon, so you can try it before deciding. If you're already a Patron, there's nothing to do: when your Patreon email matches your verified Nadeshiko email, your membership links itself.

Nadeshiko has always been free, and it will stay that way. Whether you join Plus, share it with a friend, or just use it to study, thank you for being part of this project! 🌸

---

We're really looking forward to hearing what you think of 3.1.0! For feedback, suggestions or questions, use the Feedback button on the site, join us on [Discord](https://discord.gg/KBeDmTUKZX), or write to contact@nadeshiko.co.
