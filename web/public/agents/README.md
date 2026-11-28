# Logos of AI assistants

Shown in the workflow history next to saves an assistant made (`web/src/app/files/workflow-history.ts`,
`AGENT_LOGOS`), by the `agent` of the save's source. An assistant with no file here gets the generic icon.
`claude.svg` is also the button of the Claude panel in the editor's toolbar (`web/src/app/workflow/editor-toolbar.html`).

The vendor's own published artwork where it can be had, and otherwise the mark as a commonly used icon set
has it. Every file is as it was downloaded (same bytes), with where it came from:

| File | Agent | From | Fetched |
| --- | --- | --- | --- |
| `claude.svg` | `claude` | Anthropic's press kit ("Download press kit" on <https://www.anthropic.com/news>, which is <https://www.anthropic.com/press-kit>): `Anthropic logos/Claude logos/3 Claude Spark/SVG/Claude Spark - Clay.svg`. SHA-256 `6d53db4be375e899c937c26cf16684a80d6e869b1928d72b37748bef2560e219` | 2026-11-11 |
| `gpt.svg` | `gpt` | The OpenAI mark of [Simple Icons](https://simpleicons.org) 16.37.0 (the icon set is CC0-1.0; the mark itself is OpenAI's trademark): <https://cdn.jsdelivr.net/npm/simple-icons@16.37.0/icons/openai.svg>. SHA-256 `2b4a04ddc2395b20d168694d3850ce2050a702c4a0cdeb4d8b31b9a970481a8c` | 2026-11-11 |
| `gemini.svg` | `gemini` | The Google Gemini mark of Simple Icons 16.37.0: <https://cdn.jsdelivr.net/npm/simple-icons@16.37.0/icons/googlegemini.svg>. SHA-256 `a6228d8846040401e941a39ed17459785e8324dbb7b870ce84233c9b3e9863a0` | 2026-11-11 |

The marks are their owners' trademarks; they are used here only to say which assistant made a save, and that the Claude panel is Claude's. Anthropic's
press kit comes with no written terms of use, and its mark is shown in its own colour and proportions. The two
from Simple Icons are plain one-colour shapes (24 x 24, the mark filling the square), made to be given a colour
by whoever shows them: `AGENT_LOGOS` says which (`tint`), and the panel draws the shape in it.

The vendors' own files for those two, should they be wanted instead: OpenAI's brand page
(<https://openai.com/brand/>, which does not answer automated clients; permission requests go to
partnercomms@openai.com), and Google's Partner Marketing Hub
(<https://partnermarketinghub.withgoogle.com/brands/google-gemini/brand-introduction/>, behind a sign-in).

To add or replace one: save the SVG here as `<agent>.svg`, add or change its row above, and its entry in `AGENT_LOGOS`.
