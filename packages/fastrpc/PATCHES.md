# Patches

Patches applied on top of BASE.env. Each entry's `source` is an upstream URL pinned
to a commit, or `armada` if it's original; a URL source with no `notes` is verbatim.
`notes` mean the file was modified.

- `patches/0001-udev-escape-substitutions-in-program.patch`
  source: armada
  notes: systemd-udevd treats both `$` and `%` inside `PROGRAM` as format specifiers, rejecting `${1#fastrpc-}` and `${n%-secure}` as invalid substitution types. Escaping them as `$$` and `%%` passes the literal shell parameter expansions to `/bin/sh`.
