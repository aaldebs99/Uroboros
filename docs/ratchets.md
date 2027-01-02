# Ratchets

A ratchet is a CI check that keeps a code quality improvement from slipping back. If a check fails,
fix the code or the inconsistent configuration. **Don't raise a cap or add a frozen exception to
make a change pass.** Run the failing task from the repository root, then run `mise run ci` before
considering the change complete.

| If the error mentions…           | Run                             | First thing to check                                      |
| -------------------------------- | ------------------------------- | --------------------------------------------------------- |
| File length                      | `mise run ratchet:lines`        | Can a self-contained responsibility move to another file? |
| Cognitive complexity             | `mise run ratchet:complexity`   | Is the failure for one function or the file total?        |
| A lint suppression               | `mise run ratchet:suppressions` | Fix the underlying type or lint error.                    |
| Hard-coded pixels                | `mise run ratchet:pixels`       | Check comments and Tailwind classes as well as CSS.       |
| Tool versions or dependency age  | `mise run ratchet:pins`         | Compare all copies of the pin.                            |
| Different local and hosted gates | `mise run ci:parity`            | Compare the workflow with the mise task list.             |

`mise run ratchet` runs the five ratchets together. `mise run ratchet:test` runs the tests for the
checker itself. CI parity is a separate task. The CLI in `tools/ratchet` exits with 0 for success,
1 for a violation or 2 when it couldn't perform the check. A missing file, unreadable configuration
or unexpectedly small scan is **not** a pass.

## The shared rules for frozen exceptions

For length, complexity, suppressions and pixels, `tools/ratchet/frozen.json` records any existing
exceptions as a `key`, an exact `value` and a `reason`. A frozen value passes only while it's above
the normal cap **and exactly matches** the measured value.

For example, if a previously frozen 1,200-line file shrinks to 1,100 lines, lower its value to
1,100 in the same commit. Otherwise someone could add those 100 lines back. If it reaches 1,000
lines, remove the entry instead. Never increase the number.

| Report        | Meaning and fix                                                                          |
| ------------- | ---------------------------------------------------------------------------------------- |
| `offender`    | A new violation. Bring it under the cap.                                                 |
| `regression`  | The measured value grew. Reduce it.                                                      |
| `slack`       | The value fell but is still over the cap. Lower the frozen value.                        |
| `stale`       | The code now meets the cap. Remove the exception.                                        |
| `unknown`     | The file or function no longer matches. Check for a rename or deletion.                  |
| `duplicate`   | A key appears twice. Keep a single accurate entry.                                       |
| `unjustified` | The reason is 20 characters or shorter. Explain the constraint and what would remove it. |

## Which files are governed

The checker uses `git ls-files --cached --others --exclude-standard`. That includes **untracked**
files unless Git ignores them. The source checks cover `.ts`, `.tsx`, `.js` and `.mjs`, excluding
`generated/` and `dist/` directories. Fixtures that deliberately break a rule use `.fixture` under
`tools/ratchet/fixtures/`. The pixel check has a narrower scope. Each scan has a `MIN_SCANNED` floor
to catch a broken file listing or wrong repository root.

## `ratchet:lines`

The cap is **1,000 physical lines**, including comments and blank lines. A NUL byte always fails:
Git could otherwise treat the source as binary. ESLint also has a separate `max-lines` rule that
counts 400 nonblank, noncomment lines where configured. Passing one check doesn't imply passing
the other.

## `ratchet:complexity`

The limits are **25 per function** and **200 for the sum of all functions in a file**. For a
function, simplify nested conditions or extract a named helper. For a file total, moving branches
into another function in the same file may leave the total too high. Move a coherent part of the
work into a sibling module.

The gate runs SonarJS cognitive complexity independently of inline ESLint directives. ESLint's own
`complexity` limit of 15 measures cyclomatic complexity instead. In a report, a path alone means
the file total. `path/to/file.ts::name` identifies a function; `#N` distinguishes repeated names
in source order, starting at 1. Unnamed functions appear as `<anonymous>`.

## `ratchet:suppressions`

The baseline is zero per file. All forms of `eslint-disable`, plus `@ts-ignore`, `@ts-expect-error`
and `@ts-nocheck`, count. When removing an existing suppression, update or remove its frozen count
in the same change. Don't replace one escape hatch with another.

## `ratchet:pixels`

Sizes in `apps/web/src/` follow the root font size and the user's **Settings › Preferences › Size**.
Use a Tailwind step such as `w-42` for 168 design pixels or `size-4.5` for 18. Otherwise divide the
design size by 16: `rounded-[0.75rem]` gives a 12-pixel radius at the default desktop size.

The scan covers CSS, TS and TSX, including strings and comments, but excludes tests and generated
code. Only the exact tokens `0px` and `1px` pass automatically. Write “a 12-pixel line” in a
comment. A measurement that genuinely needs device pixels must carry `px-allow: <reason>` on the
same line with a reason longer than 20 characters. Bare numeric component props aren't CSS lengths
as far as the scanner is concerned.

## `ratchet:pins`

Change all copies of a pin together. The checker parses configuration files rather than searching
text, and there's no exceptions list.

| Pin         | Where to check                                                                                                                                       |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| pnpm        | `.mise/config.toml`, `package.json` (`packageManager` and `devEngines.packageManager.version`), `Dockerfile` (`PNPM_VERSION`). Keep `onFail: error`. |
| Node        | The mise pin and Dockerfile `NODE_VERSION` must agree and satisfy the `engines.node` lower bound in `package.json`.                                  |
| Release age | Every Renovate `minimumReleaseAge` of `3 days` must match pnpm's `4320` minutes in `pnpm-workspace.yaml`. Don't shorten the wait.                    |

After changing mise tool pins, refresh the lock for every supported platform. If you introduce a
new copy of a pin, update `tools/ratchet/src/pins.ts` and the matching Renovate group. A missing
or symlinked Dockerfile or missing version argument is a layout error.

## `ci:parity`

When adding a gate, define a mise task, add it to `[tasks.ci].depends` in `.mise/config.toml` and
add a standalone `run: mise run <task>` step to `.github/workflows/ci.yml`. Make sure the required
`ci` job depends on every job running a gate. Run `mise run ci:parity` to compare both sets.

A trailing YAML comment is fine. A multiline shell body, chained commands, extra flags or other
noncomment references to `mise run` make the comparison ambiguous. Missing or empty gate sets and
`continue-on-error` also fail. Release workflows aren't part of the comparison.

## Pre-push hook

The hook in `.lefthook.toml` runs `mise run ratchet` before a push. If it stops you, reproduce the
failure with the individual command above. A successful hook doesn't replace the full CI run.

[All guides](README.md)
