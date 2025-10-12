import { bucket } from "../firebase-config";

async function getSignedUrl(path: string) {
  const [url] = await bucket.file(path).getSignedUrl({
    action: "read",
    expires: Date.now() + 6000 * 60 * 10,
  });
  return url;
}

export default getSignedUrl;
