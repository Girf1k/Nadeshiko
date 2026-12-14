# Grammar points (task 57)

One YAML file per point in `<level>/<slug>.yml`, plus `<level>/_units.yml` naming the level's units. Folders that
start with `_` are ignored (drafts, old formats). `n5/te-mo-ii.yml` is the reference: copy its shape.

Each file is two things: a **rule** that finds the point in our corpus, and a **lesson** written around the
sentences the rule finds. Lesson text is English only for now.

## Fields

| Field | What |
|---|---|
| `slug` | lowercase romaji, hyphens (`te-mo-ii`, `ga-subject`) |
| `level`, `unit`, `order` | `N5`, the unit number from `_units.yml`, position inside the unit from 1 |
| `pattern` | how the point is written (`〜てもいい`, `が`, `〜ている ①`). It is also the lesson's address (`/grammar/てもいい`: no 〜, circled number, note in brackets or `?`, only the first of `・` forms), so editing it moves the lesson. Two points that would share an address get a sense word in `GRAMMAR_NAME_OVERRIDES` (`frontend/shared/utils/grammarName.ts`, `から-理由`); its test fails until they do |
| `notes` | why the rule is shaped as it is, what it leaves to other points, pilot precision |
| `lesson`, `search`, `searchAs` | defaults `true`, `true`, none. A point the rule cannot catch at 95 % has `search: false` |
| `examples`, `pinned`, `hidden` | `auto` (default) picks sentences from the matches; `pinned` shows only `pinned` public ids. `hidden` public ids are never shown |
| `meaning` | a few words, lowercase (`may, it is fine to`) |
| `summary` | one short sentence: what it is for |
| `details` | `category` (Particle, Expression, Verb ending, Conjunction, Copula, Adjective ending…), `attachesTo`, `register` (Casual, Standard, Polite, Formal) |
| `structure.standard`, `structure.formal` | rows: `attachesTo` (a short label), `form`: an abstract formula drawn as chips joined by +. First the word class as it must appear (`Verb (て)`, `い-adj (−い)`, `Noun / な-adj`, `Verb (stem)`), then the pieces the learner adds; `g: link` for the joint (て, で, も…), `g: core` for the point itself. No concrete example words here, and no `find` on rows (the page shows no sentence per row) |
| `usage` | 3 to 5 blocks: `heading`, `paragraphs`, `examples` (one `find` expression per sentence shown) |
| `synonyms`, `related` | `slug`, `pattern`, `meaning`, `level`, `difference` (how it differs from this point, 1–2 sentences) |
| `rule.patterns` | the matcher rule, see `../matcher.ts` |

`formal` may be empty when the point has no polite variant worth showing.

## Sentences: `find`

Lessons do not name sentences. Every usage example has a `find`: a regular expression on the whole sentence.
The page shows the first usage block's sentences next to its text (give it 1–2), the other blocks as notes (their
`examples` are optional), and nine more matches as scenes. The lesson shows the best match of the rule (safe, with a scene, short, a title not used yet)
whose sentence fits it, and never the same sentence twice. So:

- Every `find` must fit at least one match: the pilot report lists each one's count (`← NO EXAMPLE` when none).
  Aim for 3 or more, so the lesson can choose.
- Make it about what the row or block shows: `てもいいですか` for the polite question, `でもいいから` for a noun.

## Rules

Read `../matcher.ts` for the token tests (`s`, `sRe`, `d`, `lemma`, `pt`, `kind`, `label`, `outer`, `labelSeq`,
`anyOf`, `not`, `optional`, `gap`, `before`, `notBefore`, `after`, `notAfter`).
`notEarlierPair` rejects two adjacent token tests anywhere before the match in the same sentence.
`notAfterPair` checks the two tokens immediately after it. Both use the symbol-filtered token stream
and stop at sentence ends. Neither adds context tokens to the highlighted span. Tokens are our parser's
(`Segment.tokens`): look at real ones before writing a rule:

```sql
select content, tokens::text from "Segment" where status = 'ACTIVE' and content like '%てもいい%' limit 5;
```

What the parser does that rules must handle (from the task 57 pilot):

- Inflections carry labels (`desiderative (〜たい)`, `progressive`, `volitional`, `polite`, `te-form`, `past`,
  `negative`, `potential`, `passive`, `causative`…), outermost first.
- Many expressions arrive as one `exp` token (`ことがある`, `ほうがいい`, `だから`, `ですから`, `してもいい`,
  `んです`): a rule needs a pattern for the joined form too.
- Known label bugs: な after a な-adjective is labelled `polite imperative (〜なさい)`; て + long vowel (助けてー) is
  labelled desiderative; plain いる after に can be labelled `progressive`. Guard against them.

## Precision bar

Run the pilot on your points (local database, read-only):

```
cd backend
node --env-file-if-exists=.env --import tsx bin/grammarPilot.ts --points a,b,c --out <file>.md [--hint a=regex]
```

Read the whole sample of 50 for each point and count the wrong ones. A point is done when 48 or more of 50 are
right. Every change to a rule needs a fresh sample (`--seed 58`, `59`…): the first sample shapes the rule and
flatters it. When a point cannot reach 48/50 (a meaning the tokens cannot tell apart), set `search: false`,
`examples: pinned` and pin 8 to 12 sentences you checked by hand.

## Writing

- Our own words. Do not copy or paraphrase other sites, books or lists (Bunpro, JLPTMatome, Tae Kim, textbooks):
  write from what the grammar is.
- Plain and precise, for a learner who knows kana. No filler, no exclamation marks.
- `{…}` marks the grammar inside a paragraph (drawn in the accent). Japanese examples inside paragraphs are short
  and natural; give their meaning in quotes.
- A lesson covers: what it expresses (and its literal sense when that helps), how it attaches to each word type,
  how it is used in real speech (questions, answers, register), nuances, and common mistakes.
