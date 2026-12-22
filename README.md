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

### Experimental Cowork options

**Plugin settings → Capabilities** lets you select 15 agent capabilities and 8 built-in connector IDs. Both sections start collapsed. Searching temporarily expands matching sections. The 15 capabilities configure only the [declarative agent in the package](https://learn.microsoft.com/en-us/plugins/overview#plugins-and-declarative-agent-actions). They don’t enable features directly in Copilot Cowork. To [extend Cowork itself](https://learn.microsoft.com/en-us/copilot/cowork/cowork-plugin-development), add skills or connectors. Experimental options may break or be removed at any time. Tenant licenses and permissions still apply.

Expand **Agent capabilities** to configure the package’s [declarative agent manifest](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/declarative-agent-manifest-1.9). Studio creates a v1.9 file on first use and references it from `copilotAgents.declarativeAgents` in `manifest.json`. Use **Agent JSON** to edit instructions and scope individual sources. Scenario models need model IDs. Embedded knowledge includes up to 10 Word, PowerPoint, Excel, TXT or PDF files of up to 1 MB each in the ZIP. Review them before sharing.

**Built-in connector presets target Copilot Cowork.** Other Copilot products may not recognize these IDs. Presets add [package-level `agentConnectors` references](https://learn.microsoft.com/en-us/plugins/configure-plugin-mcp-servers), not remote endpoints or declarative agent actions. They share the 10-connector limit with custom MCP servers. You can also select a preset under **Connectors → + → Existing connector**. `Dataverse` enables knowledge search; `shared_dataverse` selects the native tools. A configured SharePoint SPFx MCP endpoint is recognized without rewriting its existing ID or authentication.

New packages use Microsoft 365 manifest 1.29; 1.28 requires tool files for remote MCP servers. Imported `devPreview` packages keep their version and `packageName`. To convert one, choose **Plugin settings → General → Manifest version → 1.29**. This updates `$schema` and excludes `packageName` from the stable ZIP. Other unsupported fields are flagged, not silently removed. Studio checks the manifest against the matching schema bundled with `@microsoft/app-manifest`, without fetching URLs from the package. Schema validation does not verify that a referenced connector is available in your tenant.

Open, Claude and Cursor plugin conversion handles standard `skills/*/SKILL.md` folders and HTTPS MCP endpoints only. Review auth, URLs, icons and metadata after conversion. Local servers, agents, commands, hooks, environment settings and credentials are not converted. ZIP limits: 1,024 entries, 72 MiB compressed, 64 MiB expanded, 12 MiB per file. Cowork's smaller per-skill limits also apply.

[What we learned testing and speeding up Cowork skills](docs/cowork-learnings.md)

## Development

Use Node.js 24 or newer. Run `npm ci`, then `npm run dev`. Run `npm test` for packaging tests and `npm run test:browser` for Playwright end-to-end tests (Edge on Windows, or `npx playwright install chromium` elsewhere). Set `STUDIO_URL` to test an existing deployment.

`npm run build` type-checks and generates the static `dist` directory. The Pages workflow builds and publishes `master`; the custom domain is configured in GitHub Pages, with a DNS-only Cloudflare CNAME pointing to `giorgioughini.github.io`.

References: [Build plugins for Cowork](https://learn.microsoft.com/en-us/copilot/cowork/cowork-plugin-development) · [Upload and manage plugins](https://learn.microsoft.com/en-us/copilot/cowork/cowork-plugins).

## License

Plugin Studio’s original code is licensed under the [MIT License](LICENSE). Third-party libraries, icons, schemas and fonts retain their own licenses. See [Licenses & notices](public/THIRD_PARTY_NOTICES.txt) for the terms and attributions included with the [published site](https://plugin-studio.giorgioughini.win/THIRD_PARTY_NOTICES.txt).

The notices file is maintained manually. Update it when changing bundled dependencies or assets. The studio’s license does not apply to your plugin content just because you edit or export it here.
