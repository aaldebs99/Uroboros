# Smart search

Smart search finds videos by what is in the picture: "a dog on a beach" finds the moment a video shows
one, though no title, chapter or caption says so. A library search looks in the pictures beside
the words ([library.md](library.md#search)), and each result says where it was found and opens at that
moment. Everything runs on your own server; nothing of your library leaves it.

It is off until you turn it on.

## Turning it on

Set `UROBOROS_SMART_SEARCH=true` on every replica. It needs two things, and everything else goes on
working without them:

1. **The `vector` extension** in Uroboros's database ([below](#the-extension)). Admins see a message in the
   web app while it is missing.
2. **Its model**, fetched once from Hugging Face into Uroboros's own storage (1 GB, or 4.5 GB for the
   large one). Nothing is fetched while smart search is off.

   Each replica that runs it also keeps a copy in its temporary folder (`$TMPDIR/uroboros-models`), up
   to the same size. While it is fetched, one file at a time (up to 0.6 GB, or 2.8 GB for the large
   one) is in the scratch folder (`UROBOROS_WORK_DIR`), which is memory in the compose stack with S3
   storage.

It then reads the stills of every video that has [scrub previews](library.md#scrub-previews), the whole
library and each new video, in the background: on two CPU cores, up to about 40 seconds a video with
`base` and 3 minutes with `large` ([models](#models)). Searches find the videos
read so far. Admin › Health shows how many that is.

With `UROBOROS_GENERATE_PREVIEWS=false` new videos have no stills, so smart search can't find them.

### Settings

| Variable                        | Default | Scope         | What it does                                                                              |
| ------------------------------- | ------- | ------------- | ----------------------------------------------------------------------------------------- |
| `UROBOROS_SMART_SEARCH`         | `false` | every replica | Turns it on.                                                                              |
| `UROBOROS_SMART_SEARCH_MODEL`   | `base`  | every replica | `base` or `large` ([models](#models)).                                                    |
| `UROBOROS_SMART_SEARCH_GPU`     | `false` | each replica  | Reads stills on this replica's [GPU](#gpu).                                               |
| `UROBOROS_SMART_SEARCH_THREADS` | `2`     | each replica  | The CPU threads each half of the model may take (one reads stills, one a search's words). |

Turned off again, searches go by words alone; what was read is kept.

## The extension

The stills' vectors are kept with [pgvector](https://github.com/pgvector/pgvector), a Postgres extension
named `vector`. Uroboros turns it on itself where its database user may, as in the compose stack below.
Elsewhere an admin of the database does, once, in Uroboros's database:

```sql
CREATE EXTENSION vector;
```

Uroboros notices within a minute; it needs no restart. With CloudNativePG, list it in the `Database`
resource instead: `spec.extensions: [{ name: vector, ensure: present }]`.

The server has to have the extension to turn on, version 0.7.0 or newer: most hosted Postgres services
do, and the `pgvector/pgvector` images are Postgres with it. The table of vectors (`picture_vectors`) belongs to
Uroboros's own user, and has no index to look after: a search compares every still, which takes some
hundredths of a second for a library of hundreds of videos, and is exact.

### With compose

```sh
docker compose -f compose.yaml -f compose/smart-search.yaml up -d
```

`compose/smart-search.yaml` runs Postgres with the extension in it and turns smart search on.

#### An existing installation

Copy its database over first, or Uroboros starts as if it were new. That Postgres image is Debian's, where
`compose.yaml`'s is Alpine's, and the two sort text differently, so each keeps its database in a volume of its
own and neither opens the other's. Each step runs only if the one before it worked. The copy holds
everything in the database, password hashes included, so it is yours alone to read, and deleted once it is in:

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

If you already started Uroboros with `compose/smart-search.yaml`, its new database isn't empty, and nothing can
be copied into it. Remove that one first, with all that was added since:
`docker compose down && docker volume rm uroboros_postgres-vector-data`.

The old database stays as it was: without `-f compose/smart-search.yaml`, Uroboros is back on it. Once
you are sure of the new one, remove it with `docker volume rm uroboros_postgres-data`.

### Updates

A newer Postgres image can bring a newer version of the extension. The database goes on with the old
one until an admin updates it, in Uroboros's database:

```sql
ALTER EXTENSION vector UPDATE;
```

Admin › Health says when that is due. Nothing else is needed: no index to rebuild, no restart, and
the vectors stay as they are.

## Models

Both are [SigLIP 2](https://arxiv.org/abs/2502.14786) by Google (Apache-2.0), which understands many
languages. The files are pinned to a revision and a checksum (`src/smartSearch/models.ts`), and checked
on their way into storage and out of it.

|                              | `base`  | `large` |
| ---------------------------- | ------- | ------- |
| Files                        | 1 GB    | 4.5 GB  |
| Memory while searching       | 1 GB    | 2 GB    |
| More while reading stills    | 1 GB    | 2 GB    |
| Stills a second, 2 CPU cores | 9 to 16 | 2       |
| In the database, a still     | 1.5 KB  | 2.3 KB  |

`large` finds more: in a library of several hundred videos, searching for a video's title found it by its pictures
alone, among the first ten, for 47% of them, and for 40% with `base`. It is best with a GPU.

Changing the model reads every video again, in the background; until then its pictures aren't found.
The old model's files stay in storage, in a folder of their own under `.models/`, which you can delete.

Hover previews and scrub previews are made first, and a video is read from its scrub previews' stills:
one a second for a short video, up to one every 10 s for a long one. What shows for less may be missed.

### GPU

`UROBOROS_SMART_SEARCH_GPU=true` reads stills through WebGPU, which uses the GPU's Vulkan driver: no CUDA
is needed. It works with NVIDIA cards, whose driver comes from the host. With an AMD or Intel one the stills
are read on the CPU: the image doesn't set up a Vulkan driver for those. The container needs the GPU as
[transcoding](transcoding.md#cpu-or-gpu) does, and its graphics capability too
(`NVIDIA_DRIVER_CAPABILITIES=all`).

WebGPU is experimental in ONNX Runtime, so a replica first has its GPU read a picture whose answer is
known, and reads on the CPU, saying why in its log, if the GPU can't or answers wrong. A search's words are
always read on the CPU, so replicas without a GPU can search.

## How it works

- **Reading stills.** The leader queues videos no reading of this model covers (`src/smartSearch/sweep.ts`),
  keeping at most 60 waiting, the newest first. A `pictures` job ([jobs.md](jobs.md)) decodes each grid of stills with ffmpeg, squashes each still to
  the model's square as the model was trained (`pixels.ts`), and stores a vector per still, at
  length 1, as pgvector's `halfvec`. A video that can't be read three times is left out
  (`picture_readings.failed_at`) and tried again a day later.
- **The model's processes** (`src/bin/embedder.ts`). ONNX Runtime blocks the process it runs in, so each half runs in
  one of its own: the words' and the stills'. They start when needed and end after ten idle minutes,
  which gives the memory back; the next search then takes about a second longer. A crash, or running out of
  memory, fails what was asked and nothing else. They get none of the server's settings or secrets,
  and the runtime's telemetry is off.
- **Searching.** A search's words become a vector, and the closest still of each of the person's videos counts when it
  is close enough (`closeness` in `models.ts`). If there is no answer within 5 s, the search goes by its
  words alone, or, kept to the pictures, answers 503, to be tried again.
- **Ranking.** A still is worth 100 points when just close enough, up to 400, added to what the words found
  ([library.md](library.md#search)). A search's next pages are
  ranked as its first: by words alone when that was, and otherwise only while the model answers (503, to
  be tried again), so none skips a video or lists one twice.
- **"Quoted phrases"** mean exactly those words, so a search with one doesn't look in the pictures.
- **The table.** `picture_vectors` is the one table no migration makes, since a database may have no extension:
  the server makes it, under a lock, once there is one (`src/smartSearch/vectors.ts`).
