# Extension preview

## Build a file format

Use Node 22.14 or newer in a clean checkout. From the repository root run the following.

```sh
pnpm install --frozen-lockfile
node packages/extension-sdk/cli.mjs init sample --format
node packages/extension-sdk/cli.mjs test sample
```

The example imports and exports starting levels as TSV. The first test checks the exact exported text. The second checks the proposed edits, species IDs and revision. To build your own two-column comma-separated format, follow these steps.

1. In `sample/manifest.json`, change the package ID to your own reverse domain, for example `lab.example.levels`. Set both file suffixes to `.levels.csv`. Keep the two handlers and their grants.
2. In `sample/handlers.mjs`, replace each literal `\t` escape with a comma. Change `.tsv` to `.csv` and `text/tab-separated-values` to `text/csv`. The two fields hold a restricted species ID and a decimal number. This parser does not accept quoting or embedded delimiters.
3. Make the same replacements in `sample/cases.json` to describe the new expected text and input. For an extra check add a third case that imports one previously unseen value for an existing species. Keep the revision and expected proposal consistent.
4. Test and pack the extension.

```sh
node packages/extension-sdk/cli.mjs test sample
node packages/extension-sdk/cli.mjs pack sample sample.zip
node packages/extension-sdk/cli.mjs inspect sample.zip
```

Confirm that the two reported digests match. The packer includes the validated manifest, its declared entry module and the declared item schema when present. Fixtures, type declarations and unrelated files stay local. Inspection never executes the package.

## Test fixtures and types

Each case in `cases.json` contains a handler ID, input and expected JSON result. Include at least one successful case per executable contribution. The CLI projects inputs by grant and checks the output permissions, revision and proposed edits before comparing the full result. A mismatch fails the command. The limit is 64 cases and 1 MiB for the fixture file. Handlers run synchronously inside a fresh QuickJS worker with a three-second host deadline. Use named `export function` declarations without imports. The generated `author.d.ts` describes parameters and results. For editor type hints add `/** @param {import('./author').ImportInput} input */` above a function accepting an argument named `input`.

Omit `--format` in a new directory to include the threshold observer, selection command and their fixtures. The observer uses speciesId and a nonnegative level in µM. Run the model and choose the first recorded sample analysis. The workbench supports one installed package and the threshold form subset. Start at `workbench/?safe` to skip installed code. Reinstall a previous ZIP to roll back. Archives include a lock and exclude executable code.

## Check both deployments

Open the static workbench with the lab offline. In Extensions select the ZIP, inspect the grants and approve. Export the example levels. Change one value in the downloaded file to 3.5, import the file, check the proposed changes, apply and undo. Reimport a file with a duplicate ID and verify the model stays unchanged. The host chooses the download name.

Repeat in the [private lab](lab.md). After accepting the edit, submit the run, disconnect, resume and compare the starting sample with the static run. The server receives the reviewed model. Extension code stays in the browser. Record the commit, package digest, browser, deployment, expected and actual values, and any confusing step in the [review packet](review/README.md). An automated example of the format conversion is in [sdk.test.ts](../tests/sdk.test.ts).

## Feed example

Paste this command in the script editor. The host resolves the units and species references once against the current revision, then proposes a standard event. It adds half of A’s starting concentration to B after step ten.

```js
export default ({model}) => ({
  kind: "core.feed.v1", baseRevision: model.revision,
  speciesId: "B", step: 10,
  amount: {scale: 0.5, value: {initial: "A"}}
})
```

The other concentration forms are {uM: 1} and {add: [left, right]}. The expression budget is 128 nodes and depth 12. Arbitrary rate laws and third-party physics providers are unsupported.

## Trust boundary

Script and package code runs in QuickJS in a disposable worker, with JSON projections, a guest interrupt, 32 MiB heap and independent host timeout. The command editor shares all IDs and starting levels plus the selection. Only select packages you trust. No independent security review has been performed. Reported hashes identify bytes and do not authenticate authors.
