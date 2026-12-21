# Live runs on Hausa Wikipedia (18 Dec 2026)

## Run 2: installed the real way, on a normal editor account

Recording with English captions: [`reference-rescue-real-install-hawiki.gif`](reference-rescue-real-install-hawiki.gif) (30 frames).

1. `User:Essa237/refrescue.js` created with the exact content of `wiki/user-scripts/refrescue.bundle.js` (SHA-256 checked equal before publishing; revision 1003756).
2. `User:Essa237/common.js` created with one load line (revision 1003757). The account is a normal user (groups: `*`, `user`), no admin rights. The save asked for a CAPTCHA, which the account owner solved.
3. The tool then loaded by itself on article pages, with no console.

Results, measured with the wiki's own parser (`action=parse`) on the text the tool put in the editor. Nothing was published; all four articles kept their revision.

| Page | Cite errors before → after | Out of "Pages with reference errors"? |
|---|---|---|
| Babban Dajin Northumberland | 2 → 0 | yes |
| Ido da aka yi wa Deotale | 1 → 0 | yes |
| Ibrahima Cissé | 1 → 1 | **no**: the tool copied the missing note (and warned it is English text to translate), but the page also lacks a notes list (`<references group="lower-alpha"/>` or `{{notelist}}`). Reference Rescue does not add that yet. |
| Dabenarti (run 1 below) | 1 → 0 | yes |

## Run 1: code pasted in the browser console, not logged in

The real tool code ran on real pages of ha.wikipedia.org, in a normal Chrome, **not logged in**. Nothing was saved: both pages still had the same last revision after the run (Dabenarti 217669, Jamus 993546).

Recording: [`ptaf-live-hawiki-demo.gif`](ptaf-live-hawiki-demo.gif) (23 frames).

## How the code was loaded

Wikipedia only runs scripts from Wikimedia sites (its Content-Security-Policy `script-src` lists `*.wikipedia.org`, `*.wikimedia.org`, … and not `localhost`). So the code was pasted into the browser console, minified with esbuild from `wiki/user-scripts/<tool>.bundle.js` (same code, no comments or spaces). On a real wiki, an editor loads the same file from their own `User:<name>/<tool>.js` page: see [admin guide, step 2](../admin-guide.md).

## A. Reference Rescue, page "Dabenarti"

1. Article view: the tool's notice appeared above the text, with "Fix missing references" also in the Tools menu. The page shows the red error *Cite error: … refs named "Reisner1960"*.
2. Clicked the link: the real source editor opened, and the tool copied the reference from the English article it was translated from (en revision 947287934) and filled the edit summary: `Reference Rescue: copied 1 missing reference from [[:en:Special:Redirect/revision/947287934|Dabenarti]]`.
3. "Show changes" opened Wikipedia's own diff: only the `Reisner1960` reference text is added.
4. Rendered by the wiki's own parser (API `action=parse`, read-only):

| | Cite errors | In "Pages with reference errors" |
|---|---|---|
| Live page | 1 | yes |
| After the tool | 0 | no |

## B. Hooked Letters, page "Jamus" (source editor)

1. "Check letters" appeared next to "Show changes". It found 2 words: "alaka" → "alaƙa" and "kida" → "kiɗa".
2. "Go to" selected "alaka" in the sentence *…yana da alaka ta kurkusa tare da [[Afrika]]…*.
3. "Replace this one" changed it to "alaƙa"; the panel then showed 1 word left.

The word list is not on Hausa Wikipedia yet, so it came from `wiki/MediaWiki-Editcheck-config-textmatch-hausa-hooked.json` (marked "not reviewed by a Hausa speaker"). Only that one request was answered locally; every other request went to the real wiki.

## Not shown live, and why

- **B in the visual editor** needs the word list in `MediaWiki:Editcheck-config.json`, which only a Hausa sysop can publish after a speaker reviews it.
- **C. Citation Alert** acts after a save. It needs a real save in a sandbox: see [admin guide, step 2](../admin-guide.md) (the user does that; Claude never saves on a wiki).
- **Yoruba** was not run live this time; the Storybook flow uses a real Yoruba page.

## Run 3: Citation Alert in a user sandbox (18 Dec 2026)

- Hausa Wikipedia puts no citation-error categories on User: pages (checked with `action=parse`: every other namespace gets them), so Citation Alert was silent in sandboxes. It now checks a sandbox draft by parsing its saved text as an article (tests written first and seen failing; 137 tests pass). Updated copy: `User:Essa237/citealert.js` rev 1003789.
- `User:Essa237/sandbox` rev 1003790: a citation with the date "12th Jan 2020". Running the updated code on that saved page showed the alert "CS1 errors: dates — How to fix".
- Rev 1003792: date fixed. No red error, no alert.
- Not yet seen live: the alert appearing by itself right after a save with the new code (on the first save the browser still had the old cached script; a hard reload fixes that).

## Gadget install on a test wiki (18 Dec 2026)

- Local MediaWiki 1.47.1 (official Docker image), content language Hausa, Vector 2022, localhost only.
- Installed by following `docs/admin-guide.md` section 3 with the files from `wiki/` unchanged: 19 gadget pages, 4 description pages, the hooked-letter list, and `wiki/Gadgets-definition-ha.txt`.
- Result: Preferences → Gadgets shows "Proven tools for African Wikipedias" with the 3 tools. Ticked, all three modules load (`ready`); Hooked Letters reads the list from its `MediaWiki:` page.
- Found: the guide did not mention the section heading page `MediaWiki:Gadget-section-proven-tools` (now added). After editing gadget pages from the command line, the web server kept an old cached gadget list until restart (APCu cache); editing on-wiki does not have this problem.
## Run 4: Citation Alert automatic after-save alert (21 Dec 2026)

- Tested live on Hausa Wikipedia (`ha.wikipedia.org`) on **21 December 2026** using **Google Chrome (Windows)** (T449750).
- Loaded `User:Aradhyarrrr/citealert.js` via `User:Aradhyarrrr/common.js`, performed a hard reload (`Ctrl + Shift + R`), and saved a broken citation (`<ref>{{cite web |url=bad-url |date=99-99-2026}}</ref>`) in `User:Aradhyarrrr/sandbox`: the Citation Alert banner (`Your edit added 4 citation errors...`) appeared automatically right after save.
- Saved a follow-up edit (`Testing second save.`) to `User:Aradhyarrrr/sandbox` while the citation error was already present: no alert appeared.
- Blanked `User:Aradhyarrrr/sandbox` afterwards.
