# Extension preview

From the repository root with pnpm dependencies installed, create and inspect a local package.

```sh
node packages/extension-sdk/cli.mjs init sample
node packages/extension-sdk/cli.mjs test sample
node packages/extension-sdk/cli.mjs pack sample sample.zip
node packages/extension-sdk/cli.mjs inspect sample.zip
```

Change the ID in manifest.json to your own reverse domain. Keep handlers.mjs as the entry point. To make a tab-separated exporter, edit saveLevels there, keep model.read and download.propose, and return a download with UTF-8 text. The preview host sets the download name. The CLI test validates the package structure. Use the trusted fixtures in design-kit/check.mjs for behavior tests of your own code. Never use Node to execute untrusted packages.

Open Extensions in the workbench, select the ZIP, inspect the grants and approve. Use the command with a checked species, inspect the changes and apply. The observer uses speciesId and a nonnegative level in µM. Run the model and choose the first recorded sample analysis. Start at `workbench/?safe` to skip installed code. Reinstall a previous ZIP to roll back. Only one installed package and the threshold form subset are supported. Archives include a lock, never executable code.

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
