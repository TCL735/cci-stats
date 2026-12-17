# media.cci.vegas: the photo and video server

A small PHP app that stores and serves the photos and videos attached to cci.vegas sessions.
It runs on the site owner's DreamHost server. How it fits with the rest of the site: the main
[README](../README.md#photos-and-videos).

It needs no database, and it accepts uploads only with a ticket signed by the cci.vegas Worker.

## Requirements

- PHP 8.1 or newer, with the `sodium` extension (built into PHP since 7.2; check with
  `php -m | grep sodium`).
- Apache with `.htaccess` files allowed (DreamHost's default).
- HTTPS for `media.cci.vegas` (DreamHost's free Let's Encrypt certificate).

## Layout on the server

The two folders sit side by side in the SSH user's home folder, the same way they sit here:

```
~/media.cci.vegas/        the web root (DreamHost creates it), from web/
    upload.php            receives uploads from the admin portal, in pieces
    admin.php             housekeeping requests from the Worker
    .htaccess
    files/                finished photos and videos, served at https://media.cci.vegas/files/
        .htaccess         serves only our file names; nothing in here can run
~/cci-media/              outside the web root, from cci-media/
    lib.php
    config.php            from config.example.php, with the public key filled in
    partial/              uploads still arriving (created automatically)
    trash/                deleted files, kept 7 days (created automatically)
```

## Installing or updating

From the repo root, with the SSH user's key loaded (replace `USER@HOST`):

```sh
rsync -av --exclude .gitignore media-host/web/ USER@HOST:media.cci.vegas/
rsync -av --exclude .gitignore --exclude config.php media-host/cci-media/ USER@HOST:cci-media/
```

The first time, create `~/cci-media/config.php` from `config.example.php` and paste in the
public key that `npm run media:key -- --put` printed. Updates never touch `config.php`,
`files/`, `partial/` or `trash/`.

To check it's working: `https://media.cci.vegas/upload.php` should answer
`{"error":"Invalid token"}`.

## Protocol

Tokens are `base64url(JSON) "." base64url(Ed25519 signature of the first part)`, made by
`worker/media/token.ts`. Every one has `"v": 1`, an `act` and an expiry `exp` (Unix seconds).

| Request                                                     | Token (`act`)                                                         | Answer                                        |
| ----------------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------- |
| `GET upload.php`, header `X-CCI-Token`                      | `upload`, with `name` and exact `bytes`                               | `{"received", "complete"}`: where to resume   |
| `POST upload.php?offset=N`, header `X-CCI-Token`, raw piece | the same                                                              | the same; 409 with `received` if `N` is wrong |
| `POST admin.php`, the token as the body                     | `admin`, with `op`: `stat`, `trash`, `list-trash`, `restore`, `purge` | see the comments at the top of `admin.php`    |

File names are always 22 random characters plus `.jpg`, `.mp4` or `.mov`. Pieces are at most
8 MB (the site sends 4 MB). A finished file is checked by its first bytes before it is
published, and is never written again.

## Tests

`media-host/receiver.test.ts` runs the same tests against this PHP app (when `php` is
installed; always in CI) and against `dev/receiver.ts`, a Node copy of it used for local
development (`npm run media:dev`). Change both together.
