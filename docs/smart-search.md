# Smart search

Remember a scene but not the title? Search your library for `a dog on a beach`. With smart search
on, Uroboros can find a frame that fits that description even if none of the words appear in the
video's title, chapters or captions. Select the picture match to jump to that moment.

Use **In the picture** to narrow the results to visual matches. Leave out quotation marks: any quoted
phrase tells Uroboros to [search text only](library.md#search). A brief scene can fall between the
sampled frames, so try a description of something else visible in the same shot.

Smart search is optional and **off by default**. The server downloads model files from Hugging Face.
It processes your search words and video frames locally. It doesn't send them to a model provider.

## Turning it on

For an **existing Compose installation**, [copy the database first](#an-existing-installation).
Starting the extra Compose file without copying switches to an empty database.

For a **new Compose installation**, use the [two-file command](#with-compose). For an external
Postgres server, check [the extension](#the-extension) and set `UROBOROS_SMART_SEARCH=true` on all
replicas. Start with the `base` model unless you've budgeted for the [larger model](#models).

Open **Admin › Health › Smart search**. First the server downloads the model. Then it processes
videos in the background, newest first. You can search the videos processed so far. Text search
continues to work while you wait.

**If a video is missing**, check whether it has [scrub previews](library.md#scrub-previews). These
are the still images you see when moving along the timeline. Uroboros needs them for picture
search. `UROBOROS_GENERATE_PREVIEWS=false` prevents new previews. The progress count on Health
covers videos with stills, not every item in your library.

### Settings

| Variable                        | Default | Where to set it                                                                          |
| ------------------------------- | ------- | ---------------------------------------------------------------------------------------- |
| `UROBOROS_SMART_SEARCH`         | `false` | Enable on all replicas. Turning it off keeps stored vectors but searches only text.      |
| `UROBOROS_SMART_SEARCH_MODEL`   | `base`  | Use the same model (`base` or `large`) everywhere.                                       |
| `UROBOROS_SMART_SEARCH_GPU`     | `false` | Enable on individual replicas with a supported [GPU](#gpu).                              |
| `UROBOROS_SMART_SEARCH_THREADS` | `2`     | CPU threads per model process on this replica. Text and image processing run separately. |

The Compose overlay sets `UROBOROS_SMART_SEARCH` to `true` explicitly. If you want to turn off
search after migrating, keep the same database volume and override that setting. **Dropping the
overlay also changes which database you use.**

## The extension

Your Postgres server needs [pgvector](https://github.com/pgvector/pgvector) **0.7.0 or newer**.
Its SQL name is `vector`. Installing it on the server and enabling it in a database are separate
steps. If Postgres doesn't offer the extension, ask your host to install it or choose an image that
includes it. If it's available, Uroboros enables it when its database role has permission.

Otherwise, as a database administrator, run this once **in the Uroboros database**:

```sql
CREATE EXTENSION vector;
```

With CloudNativePG you can instead declare `spec.extensions: [{ name: vector, ensure: present }]`
in the `Database` resource. Uroboros checks again within a minute. No restart is necessary.

### With Compose

For a fresh installation, configure [the usual settings](../README.md#quickstart), then run:

```sh
docker compose -f compose.yaml -f compose/smart-search.yaml up -d
```

Use both files for future Compose operations on this stack. The overlay supplies Postgres with
pgvector and enables the feature. The default Alpine image and the overlay's Debian image can
sort text differently, so they use **separate database volumes**. Don't point the new image at
the old data directory.

#### An existing installation

Schedule downtime. Take a separate backup first. These commands assume the default Compose service,
database and role names, a **fresh destination** and enough space for both databases and the dump.
Run them from the project directory. Make sure `uroboros.dump` doesn't already exist: the redirect
would overwrite it. The dump contains private records, including password hashes.

Stop application writes, start the original database alone, dump it, then restore into the new
volume. The commands stop at the first failure. If that happens, keep the dump private and check
which step failed before continuing.

```sh
docker compose stop uroboros &&
docker compose up -d --wait postgres &&
(umask 077 && docker compose exec -T postgres pg_dump -U uroboros -Fc uroboros > uroboros.dump) &&
docker compose down &&
docker compose -f compose.yaml -f compose/smart-search.yaml up -d --wait postgres &&
docker compose -f compose.yaml -f compose/smart-search.yaml exec -T postgres \
  pg_restore -U uroboros -d uroboros --single-transaction < uroboros.dump &&
rm uroboros.dump &&
docker compose -f compose.yaml -f compose/smart-search.yaml up -d
```

This copies the database, not the media files. Sign in and verify your accounts, library and
Health page. Keep a backup. The original volume won't contain changes made since the copy.

**After a successful move**, the live database uses `uroboros_postgres-vector-data`. Keep that
volume. The original database is in `uroboros_postgres-data`. Only after verifying the migration
and deciding you no longer need the old database can you reclaim its space with
`docker volume rm uroboros_postgres-data`. These are the default names. Check your actual project
and volume names first, especially if you set a custom Compose project name.

#### If you started the overlay before copying

**Skip this section if the move succeeded.** Don't restore into an already initialized destination.
Back up any new data first. Only if the new database is disposable and you've confirmed which
volume is which, remove the overlay's containers and its **new** database volume before retrying
the copy. Stopping containers alone keeps the volume attached. With the default project names:

```sh
docker compose -f compose.yaml -f compose/smart-search.yaml down &&
docker volume rm uroboros_postgres-vector-data
```

Don't use `down -v`: it can remove other volumes too. Leave the original database volume intact.

### Updates

Updating the Postgres image may install a newer extension on the host without updating the database.
When Health reports an update, a database administrator can run:

```sql
ALTER EXTENSION vector UPDATE;
```

The vectors stay in place. There's no search index to rebuild or service to restart.

## Models

Both options use Google's multilingual [SigLIP 2](https://arxiv.org/abs/2502.14786) (Apache-2.0).
The server checks pinned revisions and checksums. These are planning estimates, not requirements
or performance guarantees:

| Resource                                                            | `base`    | `large`     |
| ------------------------------------------------------------------- | --------- | ----------- |
| Model files in shared storage, plus a local copy per active replica | 1 GB each | 4.5 GB each |
| Largest temporary download                                          | 0.6 GB    | 2.8 GB      |
| Memory for text search                                              | 1 GB      | 2 GB        |
| Additional memory while processing images                           | 1 GB      | 2 GB        |
| Frames per second on two CPU cores                                  | 9–16      | 2           |
| Database space per frame                                            | 1.5 KB    | 2.3 KB      |

Allow space in `$TMPDIR/uroboros-models` on each replica and in `UROBOROS_WORK_DIR` during the
download. The latter can be memory-backed in Compose. On two cores a video can take about 40 seconds
with `base` or three minutes with `large`.

In a trial on several hundred videos, searching by title using only pictures put the right video
in the first ten results 40% of the time with `base` and 47% with `large`. Your library may differ.
Changing models requires processing the videos again. The old model's files stay under `.models/`
in storage. Remove only the unused model's directory if you need the space.

### GPU

For NVIDIA, expose the device as for [hardware transcoding](transcoding.md#cpu-or-gpu), include
graphics capabilities (`NVIDIA_DRIVER_CAPABILITIES=all`) and enable `UROBOROS_SMART_SEARCH_GPU`.
Image processing uses WebGPU over Vulkan, not CUDA. The image doesn't provide AMD or Intel Vulkan
drivers for this feature. Text queries always run on the CPU.

The WebGPU backend is experimental. Each replica runs a known image through it first. If the check
fails or returns the wrong result, the replica logs why and uses the CPU instead.

## How it works

### Reading stills

Once a minute the leader fills the [pictures queue](jobs.md#the-job-queue) up to 60 jobs. A worker
decodes the preview grids, resizes each frame to the model's square input and saves a normalized
vector (a numeric description) for each frame. Sampling ranges from once a second to once every ten
seconds. After three failed attempts the video waits a day before another try.

The server creates `picture_vectors` under a lock only when the extension is available. It stores
`halfvec` values and compares frames directly, without a separate approximate search index.

### The model's processes

Text and image processing run in separate processes so a slow prediction doesn't block the web
server. They start on demand and exit after ten idle minutes to release memory. The first search
afterward may take an extra second. The runtime's telemetry is disabled. If a process runs out of
memory, check the model's memory requirements above and the container limits.

### Ranking

Each video's closest qualifying frame contributes 100–400 points in addition to its
[text matches](library.md#search). If the model doesn't answer within five seconds, a new combined
search can return text results alone. A picture-only search or a later page that needs the same
visual ranking can return 503 instead. Try again. Keeping the ranking consistent prevents skipped or
repeated results between pages.

[All guides](README.md)
