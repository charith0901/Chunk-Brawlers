# Cross-package requests

Use this folder when you need a change in a package you don't own, including `packages/shared/`.

Create one file per request: `docs/requests/YYYY-MM-DD-<from>-to-<owner>-<slug>.md`

```md
# <short title>
- From: <your agent>
- To: <owning agent>   (Architect for shared/ or new dependencies)
- Status: open | accepted | done | rejected
- Blocking: yes/no (what is blocked)

## What I need
<the API, type, or behaviour, ideally as a TypeScript signature>

## Why
<the feature it unblocks>

## Workaround meanwhile
<the local mock or stub you're using until this lands>
```

The owner (or the Architect, when merging) updates `Status`. Don't wait idle on a request. Mock the thing and keep going.
