# Plugin Studio

[Open Plugin Studio](https://plugin-studio.giorgioughini.win/) to edit and package plugins for Microsoft Copilot Cowork. React, CodeMirror, YAML parsing, icon processing and ZIP handling all run in your browser. The site has no application server, telemetry or remote fonts. It does not contact the MCP endpoints you enter.

**Your plugin data stays in this browser.** GitHub Pages serves the site files, but Plugin Studio never sends your plugin files, edits or settings to a server. The production site’s Content Security Policy blocks network connections from the editor. Select the shield in the header for storage and backup details.

The five-step tour appears once per browser profile. Use **Previous** and **Next** or the left and right arrow keys to navigate, and **Skip tour** or Escape to exit. Replay it from **More actions → Take the tour**.

## From draft to ZIP

1. Edit the sample, choose **New plugin**, or **Import** a Microsoft 365 package. Each imported plugin opens as a new local copy. Select the plugin name in the explorer to switch drafts.
2. Add skills or connectors with **+**. Choose **Existing connector** to reference a connector by ID without packaging a server URL or authentication settings, or **Remote MCP server** to configure an endpoint. Drop `.md`, `.skill` or standalone skill ZIP files into the current plugin. The import picker also lets you start a separate plugin with those skills.
3. Use **Visual** or **Code** to edit skill frontmatter and instructions, a connector or the manifest. Skill folders track the YAML name; add and remove skills in the explorer. **Attach files** adds references, assets or scripts without running them.
4. Replace the sample publisher and policy URLs under **Plugin settings → Developer**. Configure icons, capabilities and authentication. Use an OAuth registration ID, never a secret. Cowork discovers tools and confirmation hints from the server, not the optional packaged tool list.
5. **Download ZIP** runs local checks and creates a Microsoft 365 package with `manifest.json` at the root. Validate it with Microsoft's tools and upload through **Plugins → Add → Upload** in Cowork. The studio does not provision, authenticate or publish a plugin to a tenant.

Drafts are stored in IndexedDB for this browser and origin, not synced or encrypted by the studio. Clearing site data removes them. Keep ZIP backups. Only import trusted content.

### Supporting files

Open **Supporting files** in the explorer to edit files grouped by their ZIP folder. You can also select a file from a skill’s **Files** list or from **Package files**. Markdown includes formatting and preview; JSON and other UTF-8 text open in the code editor. Invalid JSON edits are saved as drafts until fixed or discarded. For binary files, use **Download** and **Replace** to keep the original path.

Use **+** next to **Supporting files** to create a text file or attach existing files at the plugin root or inside a skill. Skill attachments can include subfolders and are limited to 20 files, 5 MB per file and 10 MB total. Use **More actions → Remove file** to delete a file; update any references in your instructions. The manifest, icons, skill definitions, agent configuration and connector tool descriptions retain their dedicated editors.

### Test and compare skills

Open a skill and choose **Evals**. **Tests** holds the requests to try and the checks that decide pass or fail, with optional time and step targets. Tests and results are saved in this browser with the skill. They follow renames, but are never added to the plugin ZIP and don’t count towards the 20-file limit. Export your tests to keep a copy.

- **Quick test** sends the skill’s text with each request. There is nothing to install, so use it while improving a skill. It doesn’t test whether Cowork picks the skill by itself, leaves out supporting files, and leaves out the time and credits for loading the skill.
- **Installed test** uses a skill installed in Cowork. **Test a draft copy** creates a test plugin with its own ID and skill name, so an installed original stays as it is. A new version can take about 20 minutes to settle. The studio never installs or removes plugins for you.

**Results** compares models, effort levels and skill versions by pass rate, credits per passed test and time. Quick and installed tests are never mixed. Missing figures show as unknown, not zero. Runs that loaded the wrong version of the skill don’t count.

The hosted site makes no connections, so it can’t run tests. Choose **Export tests**, run them with the Cowork CLI, then import `results.jsonl` and `summary.json`:

```console
cowork evals run tests.json -m sonnet-5.5 --flag reasoningEffort=low --out results
```

#### Run tests on your computer

The local runner adds a **Run tests** button and shows where the time went in each run. You need Node.js 24 or newer and the Cowork CLI, signed in with `cowork auth login`. Then run:

```console
npm ci
npm run local
```

Open the address it prints. Use `npm run local -- --cowork <path>` if the CLI isn’t on your PATH. Browser storage belongs to one address, so plugins from the hosted site don’t appear here: move them with **Download ZIP** and **Export tests**.

- **Tests spend your Cowork credits.** Runs stop at 100 credits unless you change the limit or choose **No limit**. Your choice is saved in this browser, not in the plugin. Cowork reports the cost only when a turn ends, so the last turn can take a run over the limit.
- **Tests are not guaranteed to be read-only.** They run in your account with your data. The runner refuses approval requests, but plugin tools can run without asking. Use requests that are safe to repeat.
- **Plugins are chosen per run**, without changing your Cowork settings. The studio warns when the choice differs from your normal setup.
- **Test chats move to a project** called “Skill evals (automated)” unless you turn that off. The runner never deletes chats.
- **Run records stay on your computer**, in the folder the terminal shows. They can contain business data and account IDs, so keep them out of source control.

#### Improve a skill with AI

**Improve with AI** is part of the local runner only. GitHub Copilot suggests one change at a time, and the studio tests each one in Cowork. It needs one more download, about 220 MB, and a GitHub account with Copilot:

```console
npm ci --prefix runner
```

It uses your GitHub CLI sign-in (`gh auth login`), and shows which account that is before you start.

- **This sends data to GitHub Copilot, after you agree.** It sends the skill’s instructions, check types and whether they passed, tool names, times, credits, token counts and text lengths. It never sends Cowork’s replies, what tools were asked or returned, or test names. You can choose to add test requests and check text, which can contain names or figures. If the AI says something else would have helped, you see what it was.
- **A change is kept only on evidence.** Each version runs at least three times. Answers must stay correct, and time or credits must improve by more than the normal spread between runs, without the other getting worse.
- **Hold-out tests stay hidden from the AI**, and run only at the end. If the new version does worse on them, it isn’t offered.
- **Rules are protected.** A change that drops a rule such as “never”, “ask first” or “stop” is refused before it is tested, unless the rule is only about wording. The AI can’t change your tests, or the skill’s name, description and files.
- **It stops** at your spending limit, after three suggestions in a row without a gain, when the AI has no more ideas, or when you press **Stop**. Credits for the hold-out tests are kept back when there is a limit.
- **Your skill changes only when you accept.** You see the full difference, and how many uses it takes to earn back the credits spent.

Candidates use quick tests. Check the final version once with an installed test before you share it.
 It accepts requests only from the page it served, so other websites open in your browser can’t start runs. Its code and network access are not part of the hosted site. Neither is Improve with AI.
### Experimental Cowork options

**Plugin settings → Capabilities** lets you select 15 agent capabilities and 8 built-in connector IDs. Both sections start collapsed. Searching temporarily expands matching sections. The 15 capabilities configure only the [declarative agent in the package](https://learn.microsoft.com/en-us/plugins/overview#plugins-and-declarative-agent-actions). They don’t enable features directly in Copilot Cowork. To [extend Cowork itself](https://learn.microsoft.com/en-us/copilot/cowork/cowork-plugin-development), add skills or connectors. Experimental options may break or be removed at any time. Tenant licenses and permissions still apply.

Expand **Agent capabilities** to configure the package’s [declarative agent manifest](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/declarative-agent-manifest-1.9). Studio creates a v1.9 file on first use and references it from `copilotAgents.declarativeAgents` in `manifest.json`. Use **Agent JSON** to edit instructions and scope individual sources. Scenario models need model IDs. Embedded knowledge includes up to 10 Word, PowerPoint, Excel, TXT or PDF files of up to 1 MB each in the ZIP. Review them before sharing.

**Built-in connector presets target Copilot Cowork.** Other Copilot products may not recognize these IDs. Presets add [package-level `agentConnectors` references](https://learn.microsoft.com/en-us/plugins/configure-plugin-mcp-servers), not remote endpoints or declarative agent actions. They share the 10-connector limit with custom MCP servers. You can also select a preset under **Connectors → + → Existing connector**. `Dataverse` enables knowledge search; `shared_dataverse` selects the native tools. A configured SharePoint SPFx MCP endpoint is recognized without rewriting its existing ID or authentication.

New packages use Microsoft 365 manifest 1.29; 1.28 requires tool files for remote MCP servers. Imported `devPreview` packages keep their version and `packageName`. To convert one, choose **Plugin settings → General → Manifest version → 1.29**. This updates `$schema` and excludes `packageName` from the stable ZIP. Other unsupported fields are flagged, not silently removed. Studio checks the manifest against the matching schema bundled with `@microsoft/app-manifest`, without fetching URLs from the package. Schema validation does not verify that a referenced connector is available in your tenant.

Open, Claude and Cursor plugin conversion handles standard `skills/*/SKILL.md` folders and HTTPS MCP endpoints only. Review auth, URLs, icons and metadata after conversion. Local servers, agents, commands, hooks, environment settings and credentials are not converted. ZIP limits: 1,024 entries, 72 MiB compressed, 64 MiB expanded, 12 MiB per file. Cowork's smaller per-skill limits also apply.

[What we learned testing and speeding up Cowork skills](docs/cowork-learnings.md)

## Development

Use Node.js 24 or newer. Run `npm ci`, then `npm run dev`. Run `npm test` for packaging, evals and runner tests and `npm run test:browser` for Playwright end-to-end tests (Edge on Windows, or `npx playwright install chromium` elsewhere). Set `STUDIO_URL` to test an existing deployment.

`npm run build` type-checks and generates the static `dist` directory. `npm run local` builds a separate copy in `dist-local` for the local runner. Runner tests use stand-ins for the Cowork CLI and GitHub Copilot, and spend no credits. The Copilot SDK has its own `runner/package.json`, so the site and its workflow never download it. The Pages workflow builds and publishes `master`; the custom domain is configured in GitHub Pages, with a DNS-only Cloudflare CNAME pointing to `giorgioughini.github.io`.

References: [Build plugins for Cowork](https://learn.microsoft.com/en-us/copilot/cowork/cowork-plugin-development) · [Upload and manage plugins](https://learn.microsoft.com/en-us/copilot/cowork/cowork-plugins).

## License

Plugin Studio’s original code is licensed under the [MIT License](LICENSE). Third-party libraries, icons, schemas and fonts retain their own licenses. See [Licenses & notices](public/THIRD_PARTY_NOTICES.txt) for the terms and attributions included with the [published site](https://plugin-studio.giorgioughini.win/THIRD_PARTY_NOTICES.txt).

The notices file is maintained manually. Update it when changing bundled dependencies or assets. The studio’s license does not apply to your plugin content just because you edit or export it here.
