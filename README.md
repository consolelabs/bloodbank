<p align="center">
  <a href="https://bloodbank.console.so/"><img src=".github/assets/banner.png" alt="Blood Bank: a directory of packages for the Blood language. Each one is installed, then type-checked." width="100%"></a>
</p>

<p align="center">
  <a href="https://bloodbank.console.so/"><img src="https://img.shields.io/website?url=https%3A%2F%2Fbloodbank.console.so&amp;label=site&amp;up_message=bloodbank.console.so&amp;style=flat-square&amp;labelColor=0a0a0a&amp;color=dc1f3a" alt="Site status"></a>
  <a href="https://github.com/consolelabs/bloodbank/actions/workflows/deploy.yml"><img src="https://img.shields.io/github/actions/workflow/status/consolelabs/bloodbank/deploy.yml?branch=main&amp;label=deploy&amp;style=flat-square&amp;labelColor=0a0a0a" alt="Deploy status"></a>
  <a href="https://bloodbank.console.so/"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fbloodbank.console.so%2Findex.json&amp;query=%24.packages.length&amp;label=packages&amp;style=flat-square&amp;labelColor=0a0a0a&amp;color=dc1f3a" alt="Number of packages listed"></a>
  <a href="https://blood-lang.org"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fbloodbank.console.so%2Findex.json&amp;query=%24.blood&amp;label=checked%20on%20Blood&amp;style=flat-square&amp;labelColor=0a0a0a&amp;color=dc1f3a" alt="Blood version used for the checks"></a>
  <a href="https://github.com/consolelabs/bloodbank/commits/main"><img src="https://img.shields.io/github/last-commit/consolelabs/bloodbank?style=flat-square&amp;labelColor=0a0a0a&amp;color=dc1f3a" alt="Last commit"></a>
</p>

<p align="center">
  <a href="https://bloodbank.console.so/"><b>Browse packages</b></a> ·
  <a href="#command-line-tool">Command-line tool</a> ·
  <a href="#safety">Safety</a> ·
  <a href="#build-the-site">Build the site</a>
</p>

Blood Bank finds libraries for the [Blood](https://blood-lang.org) language on GitHub, runs each one's install command in a new project, type-checks the result, and publishes what happened.

| Result | What it means |
|---|---|
| 🩸 **Works** | It installed and type-checked |
| ⚠️ **Fails check** | It installed, but type-checking failed |
| ⛔ **Won't install** | The install command failed |
| ⚪ **Not checked** | No result yet, or the check ran out of time |

<a href="https://bloodbank.console.so/"><img src=".github/assets/screenshot.png" alt="The Blood Bank site, showing how many packages work and a list of packages with their results" width="100%"></a>

> [!NOTE]
> "Works" is not a security review. Blood Bank isn't made by or affiliated with Blood or Anomaly.

## Command-line tool

`bloodbank` searches the directory and adds packages from your terminal. Build it with Blood 0.0.19:

```sh
cd cli && blood build -o ./bloodbank
./bloodbank update https://bloodbank.console.so/index.json
./bloodbank search uuid
./bloodbank info uuid
```

In a Blood project, `bloodbank add NAME` runs the tested install command. If a package wants files, the network or other access, it stops and says so until you pass `--allow`.

## Build the site

Needs only Node 22 or newer. There are no npm packages to install.

```sh
npm run build
open dist/index.html
```

Every push to `main` builds and publishes the site with GitHub Actions.

## Refresh the data

The `Daily check` workflow finds new and changed packages, checks them on a GitHub-hosted Linux machine, commits the results to `data/` and publishes the site. It runs every day at 20:17 UTC. Failures get another try after a week. A new Blood release means everything is checked again.

To run it by hand you need Linux with `bubblewrap`, or macOS on Apple Silicon, plus Node 22 or newer, Blood in `~/.blood`, and the GitHub CLI signed in. The published results come from Linux, and `npm run check` checks everything again if the last results came from another system.

```sh
npm run discover   # finds packages: about a minute
npm run check      # checks new and changed ones: a full first run took over half an hour
npm run build
```

`npm run check -- --failed` tries failures again. `npm run check -- owner/repo` checks one repository.

Results are kept per Blood version in `data/checks.json`, so history builds up as Blood releases. Only the newest version keeps full details.

## Safety

`blood check` may run a package's compile-time code, so strangers' code is handled in a sandbox (`indexer/sandbox.mjs`: bubblewrap on Linux, `sandbox-exec` on macOS):

- Downloading has network access but can't read your home folder.
- Checking has no network either, and can write only to a throwaway folder.
- Neither sees your environment variables. On macOS, both are cut off from the keychain.
- The checker tests the sandbox first and stops if it lets anything through.

Packages are never run, and neither are their tests.

## Layout

| Path | What it does |
|---|---|
| `indexer/discover.mjs`, `official.mjs`, `readmes.mjs` | Collect packages from GitHub |
| `indexer/check.mjs` | Installs and type-checks each one |
| `indexer/rules.mjs` | Which packages are listed, and how install commands are built |
| `indexer/accept.mjs` | Refuses a run's results if they look broken |
| `indexer/build.mjs` | Writes the site and `index.json` to `dist/` |
| `site/` | Styles, script, fonts and images |
| `cli/` | The command-line tool, in Blood |

Tests: `npm test`, and `blood test` in `cli/`.

Fonts in `site/fonts/` are Anton, Sometype Mono and JetBrains Mono, under the SIL Open Font License.

## License

[MIT](LICENSE), © 2026 Console Labs. This covers our code. The package READMEs and descriptions in `data/` belong to their authors, and the fonts keep their own license.

---

<p align="center">Built by <a href="https://console.so">Console Labs</a></p>
