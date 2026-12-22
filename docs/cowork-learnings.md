# What we learned testing and speeding up Copilot Cowork skills

Last updated: 22 December 2026. Tested with Cowork CLI 2.0.126, in one account.

Most of these numbers come from one real skill: a read-only lookup that runs two small Dataverse queries, merges them and shows a table of about 20 rows. Expect different numbers for other skills. Cowork changes quickly, so retest before relying on any of this.

**How sure we are**

- **Measured**: seen in repeated runs.
- **Early**: one or two runs, or one account.
- **Documented**: stated in Microsoft's documentation or the CLI itself.

## The short version

1. **Look at where the time goes before changing the model.** Rewriting the skill cut a typical run from 97 to 26 seconds. Switching to a cheaper model alone cut it to 74. (Measured)
2. **Cowork is slow at typing, not at fetching data.** The two queries took 1 to 4 seconds. Typing the script and the answer took most of the rest. (Measured)
3. **For a step that other tasks depend on, measure the seconds it adds**, not how long it takes to show a table.
4. **Check answers against the real data.** A fast answer or a tidy table can still be wrong or incomplete.
5. **Test accuracy many times before you trust it.** One design was right in its first 42 runs, then wrong in 4 of 126. (Measured)

## Making skills faster and cheaper

| Learning | Evidence | How sure |
| --- | --- | --- |
| A script inside SKILL.md is retyped by the model on every call. Shorter scripts save time directly. | About 9,800 characters took 30 s on Opus 5.5 medium. About 4,000 took 14 s. | Measured |
| Do not use threads around tool calls in a script. It moved the script to a slower runner. | 37 to 48 s lost per run, in all 26 list and count runs. Running the two queries in sequence avoided it. | Measured |
| Loading a script from a file, or reading a file before a data call, also uses the slower runner. | About 40 s added. | Measured |
| If one task needs the same step several times, save the script once and run it again by its path in the same chat. Nothing is retyped. | A repeat added under 2 s, against 7 to 11 s the first time. | Measured |
| Calling data tools directly, with no script, is as fast as a short script the first time, but slower on repeats and less accurate. | First use 6 to 11 s, repeats 7 to 10 s. Right in 122 of 126 runs, against 93 of 93 for the script. All 4 errors were on Sonnet 5.5 low: a wrong category, a mistyped ID and two altered names. | Measured |
| A script in the skill's folder cannot be run by its absolute path. | Cowork replied that the path must be workspace-relative. | Early |
| The final answer is retyped too. Long IDs and links are expensive. | Dropping one ID column saved about 4.5 s on 21 rows. Full links more than doubled the time to write about 20 rows: 21 s against 8 s on Opus 5.5 medium. | Measured |
| Have the script return the finished reply, and tell the skill to send exactly that. | The required summary line was exact in 1 of 26 runs before, and 12 of 12 after, on Opus 5.5 medium. | Measured |
| A connector tool is much faster than a typed script as a step in a larger task. | It added about 2.6 s, compared with about 14 to 15 s for the short script. | Early |
| For a single simple sum, the model can work it out with no script. Keep code for anything longer. | On an invented fuel-cost skill, removing the script took a run from 9.9 to 3.7 s. It was right in 6 of 6 runs, which is too few to rule out rare mistakes. | Early |
| For a very short task, getting started is most of the wait. | Startup was 1.9 of 3.8 s with no tools, and 4.9 of 5.9 s with one skill load. | Early |
| Even one tiny tool call takes about 6 to 9 s end to end through the CLI. | Several small probes. | Measured |

### Keep code for exact work

Merging, counting, sorting, classifying, and copying IDs or names are safer in code. A model doing them itself is usually right, so a few test runs look perfect. The mistakes are rare, and they look like normal answers.

### Writing clearer instructions

- **Remove conflicting rules.** "One line only", "add notes" and "no extra commentary" together gave a different format almost every time.
- **Avoid "if a result looks wrong, say so".** Sonnet questioned a correct zero in 5 of 6 runs.
- **Stop when something fails.** A fallback query returned a partial list that looked complete. An error is safer.
- **Say when a step needs two calls.** "One lookup" that really takes two is confusing.
- **Move rarely used instructions to `references/`.** Everything in SKILL.md loads each time the skill runs. (Documented)

### Choosing a model

- Compare **credits per correct answer**, not credits per run.
- On this skill, Sonnet 5.5 at low effort was the cheapest setup that got every answer right. Opus 5.5 Fast was the quickest, at three to four times the credits.
- More effort did not improve any answer. We compared low and medium only.
- A model can fail in its own way. GPT 6.2 Sol rewrote the script and left out columns in 6 of 10 runs, although it named the right rows.

## Running tests

- `cowork evals run` sends each test request to real Cowork and saves pass or fail, time, credits and tool calls. (Documented)
- **Always choose the plugins explicitly**, with the `COWORK_ENABLED_PACKAGES` environment variable for that process. With no list, Cowork loaded a skill from a plugin that was installed but not selected, and listed about 148 skills instead of 44. (Early; the counts are the model's own.) In our first runs a needed data plugin was missing, and the model improvised an incomplete answer.
- **Do not use `cowork config set enabled_packages` for tests.** It can change the settings used by the web app.
- **Set the model and effort explicitly.** `cowork evals run` does not save which model answered. The full turn record and the transcript do.
- **Credits per run may be incomplete.** Charges can be added when a chat closes, and the cost report was still empty on the same day.
- **Use read-only requests.** `cowork send` approves most tools by default, and plugin tools may run without asking, even in `evals run`.
- **Keep transcripts out of your repository.** The default file name contains your tenant and user IDs, and it is saved in the current folder. Pass `--output`.
- **On Windows, save transcripts in a folder with a short path.** The file name is about 95 characters. When the full path passed 260, the CLI crashed after the paid turn had finished and the result was lost. (Measured, 2 of 2)
- **Include a request that should not trigger the skill.**
- **Run each test at least three times** before choosing a winner. One run is only a first look.
- **Run the final version at least 10 times per test** before you rely on it. If a test fails 1 time in 5, three runs miss it about half the time and 10 runs about 1 time in 10. Even 10 correct runs can't rule out rarer mistakes.
- **Look at each question and model separately.** An overall 122 of 126 hid one question on one model that was wrong in 4 of 20 runs.
- **Do one warm-up run before comparing costs, and leave it out.** The first run cost 14.4 credits, and the next two about 7 each. Without a warm-up, whatever is tested first looks more expensive. We think this is a cold cache. (Early)
- The built-in judge sees only the question, the final answer and your checks. Use exact checks for data.

### Keeping test chats out of the way

- We found no option for hidden or temporary chats.
- Run the test normally, save its transcript, then move the chat with `cowork projects add-task <project> <chat>`. It leaves the main chat list.
- Do not run tests inside the project. Its memory and files could influence later runs.
- **Never use `cowork conversations purge-all` to clean up.** It deletes every chat and also erases saved memories.

## Testing a draft before publishing it

| | Quick test | Installed test |
| --- | --- | --- |
| How | Put the draft's text in the prompt | Install it as a personal plugin with its own ID and skill name |
| Wait per version | None | About 20 minutes after installing, 13 after an update (one measurement each) |
| Tests the instructions | Yes | Yes |
| Tests whether a normal request triggers the skill | No | Not reliably: the draft was not picked in 2 of 2 tries, one of them before it had settled |
| Leaves out | The skill-loading step | Nothing we know of |

- Use quick tests while improving a draft, and an installed test for the final version. Do not mix their results.
- **Wait until several checks in a row agree.** A new version first appeared after about 2 minutes, but Cowork kept switching between old and new for much longer. Removing a plugin took about 16 minutes. (Early)
- **Check the plugin version in the transcript of every run.** It records the folder the skill was loaded from, including the version. The old version still turned up in checks after an update had looked settled. (Early)
- **An upload can be refused by Microsoft's safety check.** A test skill that said "reply with exactly this text and nothing else" was flagged as a jailbreak. The same lookup, written as a normal skill with a purpose, steps and an output format, was accepted. (Early)
- A test plugin was off by default in the web app after installing. (Early)
- A draft competes with an installed skill that has the same trigger phrases, so give it a distinct name.
- **With many skills installed, some are listed by name only.** The model said our draft had no description in its list, which would explain why a normal request did not trigger it. So were 9 of the 15 personal skills it named. (Early; the model's own account, not a log)

## Letting AI improve a skill

We built this into Plugin Studio's local runner and tried it on one invented skill. Three kept changes took it from 13 to 3.7 seconds, with the hold-out tests still correct, for about 116 Cowork credits. (Early: one skill, one run)

- **Ask for one change at a time, and say what counts as one.** Asked for "one change", the AI bundled three fixes. It stopped after we added that the script, the answer format and the error handling are three changes.
- **Block changes that drop a rule, whatever the rule is about.** Our first filter looked for risky verbs, and missed "never book a room without asking". Tests rarely cover rules like that, so they would still pass.
- **Keep some tests hidden from the AI**, and use them only to judge the final version.
- **Confirm the final version with many more runs.** Three runs per change are enough to steer by, but not to prove accuracy.
- **Be careful when the AI swaps a script for the model's own work.** It is the easiest way to look faster, and the easiest way to add rare mistakes.
- **Measurements are often enough.** Times, sizes and tool names led to useful suggestions without sending any answers or data.

## What we got wrong

- **"You need browser automation to test Cowork."** The Cowork CLI does it directly.
- **"Moving the script to a separate file will save the typing."** Cowork refused the path, and first tests of loading it another way were slower.
- **"A cheaper model is the main saving."** The skill's design mattered more.
- **"Calling the tools directly is the best option."** It won the early, small tests and lost the larger ones.
- **"Results never show which model answered."** The full turn record does.

## Still open

- Can a connector show its own table, so the model does not retype it?
- Can two draft versions be installed side by side, to avoid waiting for updates?
- How do results change for other people's accounts and larger lists?
