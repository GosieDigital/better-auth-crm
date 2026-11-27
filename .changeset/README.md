# Changesets

This folder is managed by [Changesets](https://github.com/changesets/changesets).

Every pull request that changes published behavior should include a changeset:

```sh
pnpm changeset
```

While the package is `0.x`, breaking changes are released as **minor** bumps and
must be called out explicitly in the changeset text.
