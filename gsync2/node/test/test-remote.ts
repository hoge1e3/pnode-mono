import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { KeyPair } from "../src/keypair.js";
import { PHPClient } from "../src/webapi.js";
import { asFilePath, asHash } from "../src/types.js";
import { serverUrl } from "./test-settings.js";

async function main() {
  const keyDir = asFilePath(await fs.mkdtemp(path.join(os.tmpdir(), "gsync2-remote-key-")));
  try {
    const keyPair = await new KeyPair(keyDir).generate();
    const api = new PHPClient(serverUrl, keyPair);
    const content = Buffer.from(`gsync2 remote test ${crypto.randomUUID()}`, "utf8");
    const hash = asHash(createHash("sha1").update(content).digest("hex"));

    const uploadedAt = await api.uploadObjects([{ hash, content, mtime: new Date() }]);
    assert.ok(uploadedAt instanceof Date);
    const downloaded = await api.downloadObjects([hash, asHash("f".repeat(40))]);
    assert.equal(downloaded.length, 1, "unknown object hashes are omitted by the PHP download API");
    assert.equal(downloaded[0].hash, hash);
    assert.deepEqual(downloaded[0].content, content);

    const after = new Date(Date.now() - 10_000);
    await api.commit(hash);
    const timeline = await api.getTimeLine(after, new Date(Date.now() + 5_000));
    const record = timeline.find(item => item.hash === hash);
    assert.ok(record, "new commit should appear in the public timeline");
    assert.ok(record.time >= after);
    assert.ok(record.public_key.length > 0);
    assert.ok(record.signature.length > 0);
    const publicKey = await crypto.subtle.importKey(
      "spki",
      Buffer.from(record.public_key, "base64"),
      { name: "Ed25519" },
      false,
      ["verify"]
    );
    assert.equal(await crypto.subtle.verify(
      { name: "Ed25519" },
      publicKey,
      Buffer.from(record.signature, "base64"),
      Buffer.from(hash, "utf8")
    ), true, "timeline signature should verify against its commit hash");

    console.log("gsync2 remote tests passed");
  } finally {
    await fs.rm(keyDir, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
