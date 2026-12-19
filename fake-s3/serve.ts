// `npm run media:dev`: a stand-in for the photo and video storage on http://localhost:8790,
// for local development, keeping files under .wrangler/media-dev/. Point .dev.vars at it,
// with its key in the URL (see mediaConfig in worker/media/host.ts):
//   MEDIA_BUCKET_URL=http://dev:dev-secret@localhost:8790/cci-media
import { createFakeS3, serveFakeS3 } from "./fake-s3.ts";

const PORT = 8790;

const fake = createFakeS3({
  dir: ".wrangler/media-dev",
  bucket: "cci-media",
  accessKeyId: "dev",
  secretAccessKey: "dev-secret",
  // Private, like the real bucket: pages show files through signed viewing links.
  allowedOrigins: ["http://localhost:5173", "http://127.0.0.1:5173"],
});

serveFakeS3(fake).listen(PORT, () => {
  console.log(
    `Stand-in photo and video storage on http://localhost:${PORT}/cci-media (files in .wrangler/media-dev)`,
  );
});
