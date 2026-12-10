// node --test cli.test.ts
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import { accepted, FakeMeilisearch, statuses } from "../lib/tests/fake-meilisearch.ts";
import { planner, tempRoot, userInput, writeAgyData } from "./tests/fixture.ts";

const here = dirname(fileURLToPath(import.meta.url));

describe("cli.ts", () => {
  it("prints help and exits 0 without reading anything", () => {
    const result = spawnSync(process.execPath, [join(here, "cli.ts"), "--help"], { encoding: "utf8" });
    assert.equal(result.status, 0);
    assert.match(result.stdout, /^使い方: node cli.ts/);
    assert.equal(spawnSync(process.execPath, [join(here, "cli.ts"), "extra"], { encoding: "utf8" }).status, 1);
  });
});

describe("sending everything", () => {
  const fake = new FakeMeilisearch();
  const root = tempRoot("agy-cli-");
  before(() => fake.start());
  after(() => { fake.server.close(); rmSync(root, { recursive: true, force: true }); });

  it("sends the main conversations from agy's data folder to the index in MEILISEARCH_INDEX and reports the result", async () => {
    writeAgyData(join(root, ".gemini", "antigravity-cli"), [
      { id: "main", title: "題名", steps: [userInput(0, "q"), planner(1, "r")] },
      { id: "sub", parent: "main", steps: [userInput(0, "q"), planner(1, "r")] },
    ]);
    fake.replies.push(accepted(1), [200, { status: "succeeded" }], statuses({ uid: 1, status: "succeeded" }));
    const env = { ...process.env, USERPROFILE: root, HOME: root, MEILISEARCH_URL: fake.target.url, MEILISEARCH_INDEX: "agy-test" };
    delete env.MEILISEARCH_API_KEY;
    const child = spawn(process.execPath, [join(here, "cli.ts")], { env });
    let out = "";
    child.stdout.on("data", (chunk) => out += chunk);
    const code = await new Promise((done) => child.on("close", done));
    assert.equal(code, 0);
    assert.deepEqual(JSON.parse(out.trim().split("\n").at(-1)!), { conversations: 1, documents: 1, skipped: 1, failed: [] });
    const [post] = fake.requests.filter((r) => r.method === "POST");
    assert.equal(post.url, "/indexes/agy-test/documents?primaryKey=id");
    assert.deepEqual((post.body as { id: string; title: string }[]).map((d) => [d.id, d.title]), [["agy_main_0", "題名"]]);
  });
});
