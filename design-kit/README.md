# EmergeNS design kit

This is a set of proposed interfaces and trusted fixtures for the implementation plan. It does not contain a production extension runtime, a solver, a Svelte app or a deployed service.

## Contents

- **Backlog.csv** lists 40 work items, effort assumptions in person-days, direct dependencies and acceptance checks. IDs are stable and independent of sort order.
- **examples/double-selection.mjs** shows the complete single-file script a user could paste into the planned editor.
- **examples/manifest.json** registers five contributions. The module **examples/handlers.mjs** implements the four functional contributions. The custom item uses **examples/threshold.schema.json**. A package author would distribute these three files at the root of their ZIP.
- **contracts/manifest.schema.json** covers the manifest subset illustrated here. A production validator must also check semantic constraints such as unique IDs, valid item references, allowed permissions by contribution type and safe archive paths.
- **check.mjs** tests the proposed contracts against small in-memory fixtures. It uses no third-party packages.

## Run the seven example tests

From this directory, using Node.js 22 or newer, run the following command.

```sh
node --test check.mjs
```

Only run the supplied trusted examples in this harness. Node imports them directly. Do not use this harness to evaluate third-party extensions. The production design requires a separate sandbox, capability checks, input and output limits, and host-controlled application of proposed edits.

## What to inspect

1. A selected-file import can propose starting concentrations. The host can reject stale revisions, duplicate species or invalid values without changing the model.
2. A threshold monitor refers to an existing species. The analysis returns the first matching recorded sample in seconds, or an explicit missing observation. It assumes validated samples ordered by time and consistent model units.
3. The same edit is available as a standalone script and a named package command. Both produce the same change set. The host owns approval and undo.

The compact test host handles one edit operation. It omits the real permission dialog, durable persistence, undo history, interpreter isolation and binary streaming. Implement these independently of the example handlers.
