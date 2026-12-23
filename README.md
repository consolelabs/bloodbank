# Blood Bank

A directory of packages for the [Blood](https://blood-lang.org) language: **[consolelabs.github.io/bloodbank](https://consolelabs.github.io/bloodbank/)**

It finds libraries on GitHub, runs each one's install command in a new project, type-checks the result, and publishes what happened. Built by [Console Labs](https://console.so). It isn't made by or affiliated with Blood or Anomaly, and "works" is not a security review.

## Command-line tool

`bloodbank` searches the directory and adds packages from your terminal. Build it with Blood 0.0.19:

```sh
cd cli && blood build -o ./bloodbank
./bloodbank update https://consolelabs.github.io/bloodbank/index.json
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

Results are refreshed by hand for now. This needs macOS on Apple Silicon, Node 22 or newer, Blood in `~/.blood`, and the GitHub CLI signed in.

```sh
npm run discover   # finds packages: a few minutes
npm run check      # checks new and changed ones: a full first run took over half an hour
npm run build
```

`npm run check -- --failed` tries failures again. `npm run check -- owner/repo` checks one repository.

Results are kept per Blood version in `data/checks.json`, so history builds up as Blood releases.

## Safety

`blood check` may run a package's compile-time code, so strangers' code is handled in a macOS sandbox (`indexer/sandbox/`):

- Downloading has network access but can't read your home folder.
- Checking has no network either, and can write only to a throwaway folder.
- Neither sees your environment variables, and both are cut off from the macOS keychain.
- The checker tests the sandbox first and stops if it lets anything through.

Packages are never run, and neither are their tests.

## Layout

| Path | What it does |
|---|---|
| `indexer/discover.mjs`, `official.mjs`, `readmes.mjs` | Collect packages from GitHub |
| `indexer/check.mjs` | Installs and type-checks each one |
| `indexer/rules.mjs` | Which packages are listed, and how install commands are built |
| `indexer/build.mjs` | Writes the site and `index.json` to `dist/` |
| `site/` | Styles, script, fonts and images |
| `cli/` | The command-line tool, in Blood |

Tests: `npm test`, and `blood test` in `cli/`.

Fonts in `site/fonts/` are Anton, Sometype Mono and JetBrains Mono, under the SIL Open Font License.
