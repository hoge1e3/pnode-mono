import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Repo } from "../src/git.js";
import { Index } from "../src/index_file.js";
import { factory as objectStoreFactory } from "../src/objects.js";
import { asFilePath, asHash } from "../src/types.js";
import { merge3 } from "../src/merge3.js";

async function withTempDir(run: (dir: string) => Promise<void>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gsync2-test-"));
  try { await run(dir); }
  finally { await fs.rm(dir, { recursive: true, force: true }); }
}

async function testIndexRoundTrip() {
  await withTempDir(async dir => {
    const indexPath = asFilePath(path.join(dir, "index"));
    const index = new Index();
    index.entries.set("src/main.ts", {
      ctimeSec: 10, ctimeNano: 0, mtimeSec: 11, mtimeNano: 0,
      dev: 1, ino: 2, mode: 0o100644, uid: 3, gid: 4,
      fileSize: 5, sha1: asHash("0123456789abcdef0123456789abcdef01234567"),
      flags: 0, path: "src/main.ts"
    });
    index.entries.set("README.md", {
      ctimeSec: 20, ctimeNano: 0, mtimeSec: 21, mtimeNano: 0,
      dev: 1, ino: 3, mode: 0o100644, uid: 3, gid: 4,
      fileSize: 8, sha1: asHash("89abcdef0123456789abcdef0123456789abcdef"),
      flags: 0, path: "README.md"
    });
    await index.write(indexPath);
    const loaded = await Index.read(indexPath);
    assert.deepEqual([...loaded.entries.keys()], ["README.md", "src/main.ts"]);
    assert.deepEqual(loaded.entries.get("src/main.ts"), index.entries.get("src/main.ts"));
  });
}

async function testObjectStoreAndRepoObjects() {
  await withTempDir(async dir => {
    const gitDir = asFilePath(path.join(dir, ".gsync"));
    await fs.mkdir(gitDir, { recursive: true });
    const store = await objectStoreFactory(gitDir);
    const repo = new Repo(gitDir, store);
    const text = Buffer.from("gsync2 object round trip\n");
    const hash = await repo.writeObject("blob", text);
    assert.equal(await store.has(hash), true);
    assert.deepEqual((await repo.readObject(hash)).content, text);
    const fetched = await store.get(hash);
    assert.ok(fetched.mtime instanceof Date);
    const entries = [];
    for await (const entry of store.iterate(new Date(0))) entries.push(entry);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].hash, hash);
    await assert.rejects(repo.readObject(asHash("f".repeat(40))));
  });
}

function testMerge3() {
  const [merged, conflict] = merge3("one\ntwo\nthree\n", "ONE\ntwo\nthree\n", "one\ntwo\nTHREE\n");
  assert.equal(merged, "ONE\ntwo\nTHREE\n");
  assert.equal(conflict, false);
  const [same, sameConflict] = merge3("one\ntwo\n", "ONE\ntwo\n", "ONE\ntwo\n");
  assert.equal(same, "ONE\ntwo\n");
  assert.equal(sameConflict, false);
  const [different, hasConflict] = merge3("one\ntwo\n", "MINE\ntwo\n", "THEIRS\ntwo\n");
  assert.equal(hasConflict, true);
  assert.match(different, /<<<<<<< MINE[\s\S]*=======([\s\S]*)>>>>>>> THEIRS/);
}

async function main() {
  await testIndexRoundTrip();
  await testObjectStoreAndRepoObjects();
  testMerge3();
  console.log("gsync2 core tests passed");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
