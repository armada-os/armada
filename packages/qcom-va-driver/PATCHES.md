# Patches

Patches applied on top of BASE.env. Each entry's `source` is an upstream URL pinned
to a commit, or `armada` if it's original; a URL source with no `notes` is verbatim.
`notes` mean the file was modified.

- `patches/0001-encoder-stamp-input-buffers-at-the-configured-frame-rate.patch`
  source: armada
  upstream: local
- `patches/0002-encoder-set-the-peak-bitrate-only-when-iris-has-the-control.patch`
  source: https://github.com/Nova-Deck/os-build/blob/7b3d9ee16061cc29e16d3297d06e653dce2b0035/packages/qcom-va-driver/patches/0001-encoder-set-the-peak-bitrate-only-when-iris-has-the-control.patch
  upstream: unknown
- `patches/0003-encoder-import-surfaces-only-when-the-vpu-is-dma-coherent.patch`
  source: armada
  upstream: local
