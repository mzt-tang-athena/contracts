# Task import and export

`@mzt-tang-athena/schemas` turns the vault into rows and rows into notes.

| Name | What it does |
| --- | --- |
| `planImport`, `importNotes` | Read note files by `kind` and write rows through `writeCells`. They never write a note. |
| `exportNotes` | Renders live rows as notes with a `generated` marker |
| `readNoteFiles`, `writeExport` | The Node side, from `@mzt-tang-athena/schemas/vault` |

The main entry stays free of Node modules.

## Decisions

- [Import row ids](../adr/20261215-import-row-ids.md): the id rule.
- [Generated copy marker](../adr/20261215-generated-copy-marker.md): the
  marker and hash on the markdown copy.
