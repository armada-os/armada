# Patches

Patches applied on top of BASE.env. Each entry's `source` is an upstream URL pinned
to a commit, or `armada` if it's original; a URL source with no `notes` is verbatim.
`notes` mean the file was modified.

- `patches/0001-alsa-give-new-nodes-their-volume-after-a-profile-cha.patch`
  source: armada
  upstream: local
  notes: Drop it once PipeWire sends the volume after a profile change itself.
