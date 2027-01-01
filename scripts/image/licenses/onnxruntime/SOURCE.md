# ONNX Runtime

Smart search (docs/smart-search.md) runs its model with ONNX Runtime 1.31.1, by Microsoft (MIT):
https://github.com/microsoft/onnxruntime. The image holds the npm package `onnxruntime-node`'s
Linux x64 library and binding under `/app/node_modules/onnxruntime-node/`, unmodified. The package
ships no licence text, and its library is statically linked against others, so both files here are
copied from the repository at the tag of the release, and the image installs this folder as
`/usr/share/licenses/onnxruntime/`.

| File                    | What                                     |
| ----------------------- | ---------------------------------------- |
| `onnxruntime.txt`       | ONNX Runtime's own licence, MIT          |
| `ThirdPartyNotices.txt` | the licences of the projects it includes |

When `onnxruntime-node` is bumped in `apps/server/package.json`, copy both again from the new tag in
the same PR.

The model itself, SigLIP 2 by Google (Apache-2.0), is not in the image: a server with smart search on
fetches it from Hugging Face.
