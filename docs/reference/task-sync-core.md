# Task sync core

`@mzt-tang-athena/schemas` holds the merge rule for task rows in SQLite.
The app and the athena server share this copy.

| Name | What it does |
| --- | --- |
| `Db` | The port: `run`, `get`, `all` and `transaction` |
| `migrate`, `migrateCentral` | Create the tables |
| `applyCell`, `writeCells` | Write cells and rows |
| `tickTask`, `untickTask` | Take the caller's parent and successor cells. They never compute a repeat's fields. |
| `Clock` | Orders changes, guards a far-future stamp, and holds the offset to athena's clock |
| `recordPush`, `centralChangesSince`, `compactChanges` | Serve the central feed |
| `pendingChanges`, `markPushed`, `applyPushResponse`, `applyPull` | Run the client side |
| `rejectedChanges`, `retryRejected`, `dropRejected` | Read and settle the changes a sync rejected |
| `pushRequest`, `pushResponse`, `pullRequest`, `pullResponse` | The wire batch schemas |
| `openSqlite` | The Node driver, from `@mzt-tang-athena/schemas/sqlite` |

[`packages/schemas/VOCABULARY.md`](../../packages/schemas/VOCABULARY.md)
maps each row column to its property.

## Decisions

- [Task sync core](../adr/20261214-task-sync-core.md): the guard, offset,
  successor and untick rules.
- [Task row shape](../adr/20261214-task-row-shape.md): the rows and the
  stamp that orders changes.
- [One bad change never blocks sync](../adr/20261224-one-bad-change-never-blocks-sync.md):
  the rejected list, the restamp and the park.
