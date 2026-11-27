# Social Audit Kit: instructions for GitHub Copilot

**Read [CLAUDE.md](../CLAUDE.md) first and follow it.** It's the operating manual for any AI assistant working in this kit, not just Claude. Its rules apply to you in full, especially: keys live in Infisical only, ask before spending, never publish without a yes, and every number in a report comes from the data files.

Where CLAUDE.md or a skill says something Claude-specific, read it like this:

- **"The Claude app" / "the Code tab"** means VS Code with Copilot chat in Agent mode. "Restart the Claude app" means "reload VS Code" (Command Palette → *Developer: Reload Window*).
- **Skills** (`/setup`, `/new-audit`, `/write-report`, `/publish`, `/doctor`) are in `.claude/skills/<name>/SKILL.md`. The matching prompt files in `.github/prompts/` load them, so the user can type the same slash commands. If the user asks for one of these in plain words, open that SKILL.md and follow it.
- **"Run in the background"** means starting the command as a background terminal, then checking on it with `npm run audit -- <slug> status`. Never block the chat on a run that takes hours.
- **Web search.** `/new-audit` needs each brand's Instagram, TikTok and YouTube handles. If you have no web search tool, fetch the brand's website and read the social links in its footer. If that fails, show the user what you found and ask them to fill in the gaps.
- **Never print secrets.** Never run `env`, `printenv`, `set`, `Get-ChildItem Env:`, `infisical secrets get`, `infisical export`, or `infisical run -- <anything that prints the environment>`. The pipeline reads keys itself through `infisical run`.
- **The user doesn't use a terminal.** Run every command yourself in the integrated terminal. The terminal step CLAUDE.md allows (`infisical login`) can run in VS Code's terminal: ask them to click into it if it needs a keypress.
